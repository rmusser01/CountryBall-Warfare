import './style.css';
import { ObjectLibrary } from './storage/ObjectLibrary';
import { READY_MADE } from './sim/editor/ReadyMadeObjects';
import type { MirrorKeep } from './sim/editor/MapMirror';
import { lobbyPreviewKey, inferBoardSize } from './ui/lobbyPreview';
import { KeyRamp, aimKeys, mapSideViewKeys, clickToPlane, sideTeleportTarget } from './ui/sideControls';
import { connectGamepad, type PadMode } from './ui/gamepad';
import { TouchControls } from './ui/TouchControls';
import { createTurnAlert } from './ui/turnAlert';
import { fastForwardFactor } from './ui/fastForward';
import { spendDirectionKeys } from './ui/spentKeys';
import { JumpTaps, pointingDelta, reelInput, releaseSpentKeys, swimInput } from './ui/ropeKeys';
import {
  dragAction,
  edgePanInput,
  isAwaitingTarget,
  isFreeTargetCamera,
  isSuperStrikeWeapon,
  isTabletopForcedWeapon,
} from './ui/targetPan';
import { snapYawToPlane } from './sim/voxel/StripPlane';
import * as THREE from 'three';
import { SoundEngine, soundFileUrl } from './audio/SoundEngine';
import {
  LocalMatchSession,
  OnlineMatchSession,
  type ActiveMatchSession,
} from './net/MatchSession';
import { NetworkClient, type ConnectionState } from './net/NetworkClient';
import {
  isValidRoomCode,
  type RoomStatePayload,
  type ServerMessage,
} from './net/Protocol';
import { RemoteMatchView } from './net/RemoteMatchView';
import { CountryballMesh } from './render/CountryballMesh';
import { createCountryPreview } from './render/CountryPreview';
import { DioramaScene } from './render/DioramaScene';
import { EditorRenderer } from './render/EditorRenderer';
import { EffectsRenderer, FIREWORK_DELAYS, ropeRingHold } from './render/EffectsRenderer';
import { getFlagPalette } from './render/FlagCanvas';
import { FortRenderer } from './render/FortRenderer';
import { DEATH_EYES_SECONDS, GraveField, type GraveLook } from './render/GraveField';
import { HybridCamera, type OrbitView, EDITOR_RAY_MAX_DIST } from './render/HybridCamera';
import { RenderInterpolator } from './render/RenderInterpolator';
import { NameplateSprite, nameplateScale } from './render/NameplateSprite';
import { EditorSession } from './sim/editor/EditorSession';
import {
  recomputeFortSlotNeighbors,
  validateCustomFortSlots,
} from './sim/voxel/FortSlotGraph';
import { isHillTool, type EditorToolId } from './sim/editor/VoxelBrush';
import { BRIDGE_SHAPE_ORDER, validateBridgePlacement } from './sim/game/BridgeBuilder';
import { FortSystem } from './sim/game/FortSystem';
import { usesHeldJump } from './sim/game/Pogo';
import { CHARGE_DURATION, MatchEngine } from './sim/game/MatchEngine';
import {
  fullHp,
  BALL_SCALE,
  DEFAULT_ISLAND_PRESET,
  FIXED_DT,
  TEAM_COLORS,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  getBoardPreset,
  type SeaDepth,
  seaOf,
  type GameMode,
  getMapSizePreset,
  STRIP_STYLE_LABELS,
  type BiomeId,
  type BridgeShape,
  type CustomSpawnPin,
  type FortSlotDef,
  type MapSizeId,
  type MatchConfig,
  type MatchView,
  type PlayerInput,
  type SimEvent,
  type TeamConfig,
  type LoserSoundId,
  type Vec3,
  type VictorySoundId,
  type WeaponId,
} from './sim/game/Types';
import { GunLock } from './sim/game/GunLock';
import { swims } from './sim/physics/Shoes';
import { GUNS, isGun, QUICK_BAR_WEAPONS, WEAPONS } from './sim/game/Weapons';
import { raycastUnits, raycastVoxels } from './sim/physics/VoxelRaycast';
import { countryMapKey, resolveCountryMap } from './sim/voxel/CountryShapes';
import { generateFortArena } from './sim/voxel/FortMapGenerator';
import { generateStrip, resolveStripStyle } from './sim/voxel/StripGenerator';
import { generateIsland } from './sim/voxel/IslandGenerator';
import { hasRoofOverhead, VoxelGrid } from './sim/voxel/VoxelGrid';
import { CustomMapStore, generateMapId, mapFitsMode, slugifyMapName } from './storage/CustomMapStore';
import { MapLibrary } from './storage/MapLibrary';
import { TeamLibrary } from './storage/TeamLibrary';
import { CountryLibrary } from './storage/CountryLibrary';
import { registerCustomNations, setHiddenCustomFlags } from './sim/game/Roster';
import { loadAudio, saveAudio } from './storage/SetupPrefs';
import { prepareClip, recordClip, canRecord } from './audio/ClipPrep';
import { preparePicture } from './ui/PicturePrep';
import { packFromZip, pictureToTile } from './ui/ResourcePack';
import { loadLandPack, saveLandPack, type SavedLandPack } from './storage/LandPackStore';
import { loadPlayerName } from './storage/PlayerName';
import { loadShowOthersMedia, saveShowOthersMedia } from './storage/MediaPrefs';
import { loadShotGhost, saveShotGhost } from './storage/ShotGhostPrefs';
import { ShotGhost } from './render/ShotGhost';
import { visibleCustomNations, visibleMedia } from './ui/teamMedia';
import { assetUrl } from './net/TeamLibraryFormat';
import { EditorDraftStore, UNSAVED_DRAFT_ID } from './storage/EditorDraftStore';
import { mapSizeError } from './sim/editor/CustomMapFormat';
import { EditorOverlay } from './ui/EditorOverlay';
import { createWheelStepper, editorKeyAction, flyClickTool, flyInput, nextHillTool, toolHasSize } from './ui/editorKeys';
import { strokeSamples } from './ui/strokeSamples';
import { createEditorSaveFlow } from './ui/editorSaveFlow';
import { EndOverlay } from './ui/EndOverlay';
import { LobbyOverlay } from './ui/LobbyOverlay';
import {
  isFortBuildTargetValid,
  pickFortTarget,
  type FortPlacementMode,
} from './ui/FortTargeting';
import { formatMapSummary } from './ui/MapSelectorControl';
import { practiceConfig } from './sim/game/Practice';
import { playedTeams, recordFinishedMatch } from './storage/SkinProgress';
import { loadPracticeSeed, savePracticeSeed } from './storage/PracticeSeed';
import { PracticePanel } from './ui/PracticePanel';
import { MatchHud, SIEGE_TOAST_MS, type MatchHudNetStatus } from './ui/MatchHud';
import { secondPress } from './ui/secondPress';
import { loadPhrasesMuted } from './ui/PhraseMenu';
import { SetupOverlay, type PreviewParams } from './ui/SetupOverlay';
import { RadarOverlay, visibleRadarScan } from './ui/RadarOverlay';
import { SpeechBubbles } from './ui/SpeechBubbles';

const MAX_FRAME_DT = 0.1;
const MAX_ACCUMULATOR = FIXED_DT * 6;
const PLACEMENT_CLICK_DRAG_PX = 6;
/** A finger tapping wanders further than a mouse clicking. */
const PLACEMENT_TAP_DRAG_PX = 14;
const PLACEMENT_RAY_MAX_DIST = 420;
const CREATIVE_BLOCK_REACH = 48;
const CREATIVE_BRUSH_REACH = 72;
const CREATIVE_REPEAT_INTERVAL = 0.16;
const POINTER_LOCK_SETTLE_MS = 40;
const POINTER_LOCK_MAX_DELTA = 120;
const DOUBLE_TAP_W_MS = 280;
const EDITOR_MIN_CAMERA_DIST = 14;
const DEFAULT_MIN_CAMERA_DIST = 16;
const SPAWN_HOVER_RADIUS = 1.8;
const AIRSTRIKE_ROTATE_STEP = Math.PI / 6;
const SNIPER_RANGE_MAX_DIST = GUNS.sniper.range;
const FPS_EYE_OFFSET_Y = 0.35;
const NET_BANNER_AUTO_CLEAR_MS = 5000;

/** Tools that only work in the orbit view. */
function needsOrbitView(tool: EditorToolId): boolean {
  return isStampTool(tool) || isFortEditorTool(tool);
}

/** Tools that show a thing on the pointer and place it with a click. */
function isStampTool(tool: EditorToolId): boolean {
  return tool === 'objects' || tool === 'move';
}

function isFortEditorTool(tool: EditorToolId): boolean {
  return tool === 'fort_keep' || tool === 'fort_slot' || tool === 'fort_bridge';
}

function cloneFortSlotDefs(slots: readonly FortSlotDef[]): FortSlotDef[] {
  return slots.map((slot) => ({
    ...slot,
    neighbors: slot.neighbors.slice(),
  }));
}

function stampPreviewFortsOnClone(
  templateGrid: VoxelGrid,
  fortSlots: readonly FortSlotDef[] | null,
  waterLevel: number,
  teamCount: number,
): VoxelGrid {
  const clonedGrid = templateGrid.clone();
  if (!fortSlots || fortSlots.length === 0) {
    return clonedGrid;
  }
  const validation = validateCustomFortSlots(fortSlots, clonedGrid, waterLevel);
  if (!validation.ready || validation.teamCount < 2) {
    return clonedGrid;
  }
  const effectiveTeamCount = clamp(Math.round(teamCount || 2), 2, validation.teamCount);
  const filteredRaw = fortSlots.filter(
    (s) => s.ownerTeamIndex === null || s.ownerTeamIndex < effectiveTeamCount,
  );
  const activeIds = new Set(filteredRaw.map((s) => s.id));
  const activeSlots: FortSlotDef[] = filteredRaw.map((s) => {
    const cloned: FortSlotDef = {
      id: s.id,
      x: s.x,
      y: s.y,
      z: s.z,
      ownerTeamIndex: s.ownerTeamIndex,
      isKeep: s.isKeep,
      neighbors: [],
    };
    if (!s.isKeep && s.bridgeTargetSlotId && activeIds.has(s.bridgeTargetSlotId)) {
      cloned.bridgeTargetSlotId = s.bridgeTargetSlotId;
    }
    return cloned;
  });
  recomputeFortSlotNeighbors(activeSlots, clonedGrid, waterLevel);
  const previewForts = new FortSystem(activeSlots, effectiveTeamCount);
  previewForts.initializeKeeps(clonedGrid, waterLevel);
  return clonedGrid;
}

const PLAYTEST_FORT_DEFAULT_TEAMS: ReadonlyArray<{ name: string; nations: string[] }> = [
  { name: 'Allies', nations: ['poland', 'uk', 'usa', 'israel'] },
  { name: 'Axis', nations: ['germany', 'russia', 'nepal', 'reichtangle'] },
  { name: 'Coalition', nations: ['france', 'japan', 'kazakhstan'] },
  { name: 'Entente', nations: ['canada', 'sweden', 'brazil'] },
];

function buildPlaytestFortTeams(
  baseTeams: readonly TeamConfig[],
  teamCount: number,
): TeamConfig[] {
  const clamped = clamp(Math.round(teamCount), 2, 4);
  const teams: TeamConfig[] = [];
  for (let i = 0; i < clamped; i++) {
    const existing = baseTeams[i];
    const fallback = PLAYTEST_FORT_DEFAULT_TEAMS[i] ?? PLAYTEST_FORT_DEFAULT_TEAMS[0];
    teams.push({
      name: existing?.name || fallback.name,
      color: existing?.color || TEAM_COLORS[i % TEAM_COLORS.length],
      isCpu: i > 0,
      cpuDifficulty: existing?.cpuDifficulty ?? 'normal',
      nations: existing?.nations?.length ? [...existing.nations] : [...fallback.nations],
      ...(existing?.ballNames ? { ballNames: [...existing.ballNames] } : {}),
      ...(existing?.ballSkins ? { ballSkins: [...existing.ballSkins] } : {}),
      graveStyle: existing?.graveStyle ?? 'headstone',
      victorySound: existing?.victorySound ?? 'fanfare',
      loserSound: existing?.loserSound ?? 'trombone',
      ...(existing?.media ? { media: { ...existing.media } } : {}),
    });
  }
  return teams;
}

const EDITOR_MATERIALS: readonly VoxelMaterial[] = [
  VoxelMaterial.GRASS,
  VoxelMaterial.DIRT,
  VoxelMaterial.ROCK,
  VoxelMaterial.SAND,
  VoxelMaterial.SNOW,
  VoxelMaterial.ICE,
  VoxelMaterial.OIL,
  VoxelMaterial.CHARRED,
  VoxelMaterial.BRICK,
  VoxelMaterial.CONCRETE,
  VoxelMaterial.GLASS,
  VoxelMaterial.WOOD,
  VoxelMaterial.STEEL,
];

const EDITOR_MATERIAL_NAMES: Record<number, string> = {
  [VoxelMaterial.GRASS]: 'Grass',
  [VoxelMaterial.DIRT]: 'Dirt',
  [VoxelMaterial.ROCK]: 'Rock',
  [VoxelMaterial.SAND]: 'Sand',
  [VoxelMaterial.SNOW]: 'Snow',
  [VoxelMaterial.ICE]: 'Ice',
  [VoxelMaterial.OIL]: 'Oil',
  [VoxelMaterial.CHARRED]: 'Charred',
  [VoxelMaterial.BRICK]: 'Brick',
  [VoxelMaterial.CONCRETE]: 'Concrete',
  [VoxelMaterial.GLASS]: 'Glass',
  [VoxelMaterial.WOOD]: 'Wood',
  [VoxelMaterial.STEEL]: 'Steel',
};

const KEY_AIM_YAW_SPEED = 1.65;
const KEY_AIM_PITCH_SPEED = 1.25;
const TORCH_TURN_SPEED = 2.4;
const KEY_CAMERA_TURN_SPEED = 2.2;
const KEY_CAMERA_TURN_EASE = 12;
const ZOOM_EASE = 14;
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

type AppMode = 'setup' | 'lobby' | 'editor' | 'match';
type PlacementMode =
  | 'airstrike'
  | 'napalm_strike'
  | 'super_strike'
  | 'homing'
  | 'teleport'
  | 'girder'
  | null;

interface PlacementRayHit {
  point: Vec3;
  normal: Vec3;
  voxel?: Vec3;
  fromSeaPlane?: boolean;
}

const RANDOM_SEED_WORDS = [
  'clay',
  'plunger',
  'island',
  'voxel',
  'bork',
  'fjord',
  'ridge',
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

function graveLook(team: TeamConfig | undefined, nationId: string): GraveLook {
  return {
    style: team?.graveStyle ?? 'headstone',
    nationId,
    ...(team?.media?.grave && { pictureUrl: assetUrl(team.media.grave) }),
    ...(team?.media?.flag && { flagUrl: assetUrl(team.media.flag) }),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function cloneMatchConfig(config: MatchConfig): MatchConfig {
  return {
    ...config,
    gameMode: config.gameMode,
    fortTemplate: config.fortTemplate,
    superWeapons: config.superWeapons,
    countryMap: config.countryMap
      ? {
          ...config.countryMap,
          countries: [...config.countryMap.countries],
        }
      : undefined,
    customSpawns: config.customSpawns
      ? config.customSpawns.map((pin) => ({ ...pin }))
      : undefined,
    customFortSlots: config.customFortSlots
      ? cloneFortSlotDefs(config.customFortSlots)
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
  const shotGhost = new ShotGhost();
  let shotGhostOn = loadShotGhost();
  diorama.scene.add(shotGhost.points);
  const fortRenderer = new FortRenderer();
  diorama.scene.add(fortRenderer.group);
  const graveField = new GraveField();
  diorama.scene.add(graveField.root);

  const editorRenderer = new EditorRenderer();
  diorama.scene.add(editorRenderer.group);

  let landPack = loadLandPack();
  const showLandPack = (next: SavedLandPack): void => {
    landPack = next;
    diorama.mesher.setPack(next.pack);
    editorRenderer.setLandPack(next.pack);
  };
  showLandPack(landPack);

  const unitGroup = new THREE.Group();
  unitGroup.name = 'units-root';
  diorama.scene.add(unitGroup);

  const hybridCamera = new HybridCamera();
  const sound = new SoundEngine();
  const savedAudio = loadAudio();
  if (savedAudio) {
    sound.setVolume(savedAudio.volume);
    sound.setMuted(savedAudio.muted);
  }
  const rememberAudio = (): void => saveAudio({ volume: sound.getVolume(), muted: sound.isMuted() });
  const speechBubbles = new SpeechBubbles(appRoot);
  const radarOverlay = new RadarOverlay(appRoot);
  const customMapStore = new CustomMapStore();
  const mapLibrary = new MapLibrary({
    local: customMapStore,
    savedBy: () => loadPlayerName() ?? 'Commander',
  });
  const teamLibrary = new TeamLibrary({ savedBy: () => loadPlayerName() ?? 'Commander' });
  const countryLibrary = new CountryLibrary({ savedBy: () => loadPlayerName() ?? 'Commander' });
  const uploadAsset = async (blob: Blob, type: 'image/png' | 'audio/wav'): Promise<string> => {
    const r = await teamLibrary.uploadAsset(blob, type);
    if (!r.ok) throw new Error(r.error);
    return r.id;
  };
  const draftStore = new EditorDraftStore();
  const objectLibrary = new ObjectLibrary();

  // Mode & world/editor/match state
  let appMode: AppMode = 'setup';
  let previewGrid = new VoxelGrid();
  let previewCountryOwnerMask: Int8Array | null = null;
  let previewParams: PreviewParams = {
    seed: 'clay-1914',
    preset: DEFAULT_ISLAND_PRESET,
    biome: 'temperate',
    mapSize: 'medium',
    gameMode: 'classic',
    fortTemplate: 'twin_citadels',
    teamCount: 2,
  };
  let previewGridDirty = false;

  let editorSession: EditorSession | null = null;
  let editorXrayEnabled = false;
  let editorCentreLine = true;
  let editorHoverHit: PlacementRayHit | null = null;
  let editorFlattenY: number | null = null;
  let editorSculpting = false;
  let pointerOverCanvas = false;
  let editorCreativeFly = false;
  /** What fly mode goes back to when the picked tool does not work in it. */
  let lastFlyTool: EditorToolId = 'add';
  let editorReturnView: { session: EditorSession; view: OrbitView } | null = null;
  let editorFastFly = false;
  let wSprintActive = false;
  let lastWTapMs = 0;
  let pointerLockedAtMs = 0;
  let creativeHoldButton: 0 | 2 | null = null;
  let creativeRepeatTimer = 0;

  let selectedSetupCustomMapId: string | null = null;
  let activeCustomGridTemplate: VoxelGrid | null = null;
  let activeCustomSpawns: CustomSpawnPin[] | null = null;
  let activeCustomFortSlots: FortSlotDef[] | null = null;
  let activeCustomWaterLevel: number | undefined = undefined;
  let activeCustomMapId: string | undefined = undefined;
  let activeCustomMapName: string | undefined = undefined;
  let activeCustomBiome: BiomeId | undefined = undefined;
  let activeCustomMapSize: MapSizeId | undefined = undefined;
  let returnToEditorAfterMatch = false;

  let session: ActiveMatchSession | null = null;
  let onlineRemoteView: RemoteMatchView | null = null;
  let lastMatchConfig: MatchConfig | null = null;
  let lastViewerTeamIndex: number | null = null;
  let wasCpuThinking = false;
  let paused = false;
  let matchOverShown = false;
  let newSkins: string[] = []; // unlocked by the match on the end screen

  let netBannerText: string | null = null;
  let netBannerWarn = false;
  let netBannerTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLobbyPreviewKey: string | null = null;
  let lobbyCustomMapPreviewId: string | null = null;
  let lobbyRoomActive = false;
  let suppressLobbyDisconnectNotice = false;
  let silentAutoRejoinInFlight = false;

  const unitVisuals = new Map<string, UnitVisual>();
  // Deaths handled this match (render-only): X eyes -> poof + grave drop -> thud + ghost
  const deathAnims = new Map<string, { t: number; drowned: boolean; poofed: boolean; pos: Vec3; viewer: number | null }>();

  // Input controller state
  const heldKeys = new Set<string>();
  let pendingJump = false;
  let pendingBackflip = false;
  let pendingLongJump = false;
  const jumpTaps = new JumpTaps();
  const aimYawRamp = new KeyRamp();
  const aimPitchRamp = new KeyRamp();
  let cameraTurnSpeed = 0; // Q/E, eased
  let zoomLeft = 0; // wheel movement still to be eased in
  // I/J/K/L stop the rope following the mouse until it moves again
  let pointingPaused = false;
  const gunLock = new GunLock();
  let fireReleaseSuppressed = false;
  // Keys still down when our blowtorch stopped or rope let go; inert until released (see spendDirectionKeys)
  const spentKeys = new Set<string>();
  let prevOwnTool: string | null = null;
  // Online hold timing for `releaseCharge` (see buildHumanInput)
  let onlineHoldStartMs: number | null = null;
  let onlineHoldKey = '';
  let pendingAimDeltaYaw = 0;
  let pendingAimDeltaPitch = 0;

  let airstrikeSweepYaw = 0;
  let bridgeYaw = 0;
  /** The sweep yaw as drawn and sent: Side View runs it along x. */
  const sweepYawFor = (grid: VoxelGrid): number =>
    grid.strip ? snapYawToPlane(airstrikeSweepYaw) : airstrikeSweepYaw;
  let bridgeShapeIdx = 0;
  const getCurrentBridgeShape = (): BridgeShape => BRIDGE_SHAPE_ORDER[bridgeShapeIdx];
  let placementHoverHit: PlacementRayHit | null = null;
  let fortPlacement: FortPlacementMode | null = null;
  let hoveredFortBuildingId: string | null = null;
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
  const renderInterp = new RenderInterpolator();
  let elapsedTime = 0;
  let lastFrameMs = performance.now();

  // Helper predicates
  const isHumanTurn = (): boolean => {
    const view = session?.view ?? null;
    return view !== null && view.isLocalPlayerControllingTurn();
  };

  /** The HUD's Skip turn / End turn button, and the gamepad's held Back. */
  const skipOwnTurn = (): void => {
    sound.unlock();
    if (!session || paused || endOverlay.isOpen() || !isHumanTurn()) return;
    session.skipTurn();
  };
  const skipAsked = secondPress(SIEGE_TOAST_MS);

  const isHumanActing = (): boolean => {
    const view = session?.view ?? null;
    return (
      view !== null &&
      !paused &&
      !endOverlay.isOpen() &&
      view.phase === 'ACTING' &&
      view.isLocalPlayerControllingTurn()
    );
  };

  /** The local human's weapon needs a click on a target before it can be used, in any view. */
  const isTargetNeeded = (): boolean => {
    const view = session?.view ?? null;
    return (
      view !== null &&
      isHumanActing() &&
      view.activeTool === null &&
      isAwaitingTarget(view.selectedWeapon, view.homingTarget)
    );
  };

  /** Waiting for a target in a view that can slide: the camera roams free, the ball stays put. */
  const isAwaitingPick = (): boolean => isTargetNeeded() && isFreeTargetCamera(hybridCamera.mode);

  /** Behind-the-ball and first-person cameras cannot slide, so there the arrows keep aiming. */
  const arrowsAim = (): boolean => hybridCamera.mode === 'behind' || hybridCamera.mode === 'fps';

  /**
   * Free look hides the pointer, so never while something on screen needs clicking (picking a target included).
   * Nor while firing from a view that rides the aim, so you see where the shot goes.
   */
  const canFreeLook = (): boolean => {
    const view = session?.view ?? null;
    return (
      appMode === 'match' &&
      view !== null &&
      view.phase !== 'MATCH_OVER' &&
      hybridCamera.mode !== 'side' &&
      !hybridCamera.isChasing &&
      !paused &&
      !endOverlay.isOpen() &&
      !matchHud.isArsenalDrawerOpen() &&
      !matchHud.isFortBuildTrayOpen() &&
      fortPlacement === null &&
      !isTargetNeeded() &&
      !(arrowsAim() && heldKeys.has('KeyF') && isHumanControlling())
    );
  };

  const setFreeLook = (on: boolean): void => {
    if (on === hybridCamera.freeLook || (on && !canFreeLook())) return;
    hybridCamera.freeLook = on;
    dragState.active = false;
    // where the pointer was says nothing now: no rope aiming or edge scrolling until it moves again
    pointerOverCanvas = false;
    if (on) requestPointerLockSafe();
    else exitPointerLockSafe();
  };

  /** The local player's ball is on the rope, standing or swinging. */
  const isHanging = (view: MatchView): boolean =>
    view.activeTool?.kind === 'rope' && view.isLocalPlayerControllingTurn();

  /** The local player's ball is under water in scuba gear. */
  const isSwimming = (view: MatchView): boolean => {
    const unit = view.getActiveUnit();
    return Boolean(unit?.alive && swims(unit, view.waterLevel) && view.isLocalPlayerControllingTurn());
  };

  /** Arrows look around the map, on any turn. While a target is being picked, buildHumanInput pans. */
  const lookWithArrows = (dt: number): void => {
    if (paused || endOverlay.isOpen() || matchHud.isArsenalDrawerOpen() || arrowsAim()) return;
    if (isAwaitingPick()) return;
    if (session && isHanging(session.view)) return; // up/down climb
    const has = (c: string): number => (heldKeys.has(c) ? 1 : 0);
    const forward = has('ArrowUp') - has('ArrowDown');
    const right = has('ArrowRight') - has('ArrowLeft');
    if (forward !== 0 || right !== 0) hybridCamera.panByInput(forward, right, dt);
  };

  /** The view rides the aim and the ball is ours to aim, so Q/E turn both (free look turns the view alone). */
  const turnAims = (): boolean =>
    arrowsAim() &&
    !hybridCamera.freeLook &&
    isHumanControlling() &&
    session?.view.activeTool?.kind !== 'critter_control';

  /** Q/E turn the camera, on any turn, except while they climb the rope. */
  const turnWithKeys = (dt: number): void => {
    const climbing = session !== null && isHanging(session.view);
    if (paused || endOverlay.isOpen() || matchHud.isArsenalDrawerOpen() || climbing || turnAims()) {
      cameraTurnSpeed = 0;
      return;
    }
    const dir = (heldKeys.has('KeyQ') ? 1 : 0) - (heldKeys.has('KeyE') ? 1 : 0);
    cameraTurnSpeed += (dir * KEY_CAMERA_TURN_SPEED - cameraTurnSpeed) * (1 - Math.exp(-KEY_CAMERA_TURN_EASE * dt));
    if (dir === 0 && Math.abs(cameraTurnSpeed) < 0.02) cameraTurnSpeed = 0;
    if (cameraTurnSpeed !== 0) hybridCamera.turn(cameraTurnSpeed * dt);
  };

  /** The mouse wheel zooms over a few frames instead of jumping. */
  const easeZoom = (dt: number): void => {
    if (zoomLeft === 0) return;
    const step = Math.abs(zoomLeft) < 0.05 ? zoomLeft : zoomLeft * (1 - Math.exp(-ZOOM_EASE * dt));
    zoomLeft -= step;
    hybridCamera.zoom(step);
  };

  const isHumanControlling = (): boolean => {
    const view = session?.view ?? null;
    return (
      view !== null &&
      !paused &&
      !endOverlay.isOpen() &&
      (view.phase === 'ACTING' || view.phase === 'RETREAT') &&
      view.isLocalPlayerControllingTurn()
    );
  };

  const isShotgunMidBurst = (view: MatchView): boolean => {
    return (
      view.phase === 'ACTING' &&
      view.selectedWeapon === 'shotgun' &&
      view.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn
    );
  };

  const isTabletopForced = (view: MatchView): boolean => {
    return (
      fortPlacement !== null ||
      matchHud.isFortBuildTrayOpen() ||
      isTabletopForcedWeapon(view.selectedWeapon, view.grid.strip)
    );
  };

  // Strike weapons are only aimed from overhead; the camera may have been changed during another team's turn.
  const forceTabletopIfNeeded = (view: MatchView): void => {
    if (view.isLocalPlayerControllingTurn() && isTabletopForced(view) && hybridCamera.mode !== 'tabletop') {
      hybridCamera.setMode('tabletop');
    }
  };

  const clearFortPlacement = (): void => {
    fortPlacement = null;
    hoveredFortBuildingId = null;
    fortRenderer.setBuildPreview(false, null, null, false, null);
    matchHud.setFortPlacementMode(null);
  };

  const enterFortPlacement = (mode: FortPlacementMode): void => {
    fortPlacement = mode;
    hoveredFortBuildingId = null;
    hybridCamera.setMode('tabletop');
    matchHud.setFortPlacementMode(mode.mode, mode.mode === 'build' ? mode.kind : null);
    if (lastPointerClient) {
      placementHoverHit = raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false);
    }
  };

  const getPlacementMode = (): PlacementMode => {
    if (fortPlacement !== null) return null;
    const view = session?.view ?? null;
    if (!isHumanActing() || !view || view.activeTool !== null) return null;
    if (view.selectedWeapon === 'airstrike') return 'airstrike';
    if (view.selectedWeapon === 'napalm_strike') return 'napalm_strike';
    if (isSuperStrikeWeapon(view.selectedWeapon)) return 'super_strike';
    if (view.selectedWeapon === 'homing' || view.selectedWeapon === 'falcon') return 'homing';
    if (view.selectedWeapon === 'teleport') return 'teleport';
    if (view.selectedWeapon === 'girder' && !view.bridgeUsedThisTurn) return 'girder';
    return null;
  };

  const clearNetBanner = (): void => {
    if (netBannerTimer !== null) {
      clearTimeout(netBannerTimer);
      netBannerTimer = null;
    }
    netBannerText = null;
    netBannerWarn = false;
  };

  const showTransientNetBanner = (text: string, warn = false): void => {
    if (netBannerTimer !== null) {
      clearTimeout(netBannerTimer);
      netBannerTimer = null;
    }
    netBannerText = text;
    netBannerWarn = warn;
    netBannerTimer = setTimeout(() => {
      netBannerTimer = null;
      netBannerText = null;
      netBannerWarn = false;
    }, NET_BANNER_AUTO_CLEAR_MS);
  };

  const setPersistentNetBanner = (text: string, warn = false): void => {
    if (netBannerTimer !== null) {
      clearTimeout(netBannerTimer);
      netBannerTimer = null;
    }
    netBannerText = text;
    netBannerWarn = warn;
  };

  const countedSessions = new WeakSet<object>();
  /** Counts the session's finished match toward skins, once; returns what it unlocked. */
  const countForSkins = (): string[] => {
    if (!session || session.view.phase !== 'MATCH_OVER' || countedSessions.has(session)) return [];
    countedSessions.add(session);
    if (returnToEditorAfterMatch) return []; // a map playtest is for trying the map, so it earns nothing
    const online = session.mode === 'online';
    return recordFinishedMatch(
      session.view,
      playedTeams(session.view.config, online ? (onlineRemoteView?.localTeamIndex ?? -1) : null),
      online ? { room: networkClient.getRoomCode() } : {},
    );
  };

  const clearMatchSession = (): void => {
    countForSkins(); // an online match can end in a hidden tab, which never drew its end screen
    session?.dispose();
    session = null;
    onlineRemoteView = null;
    shotGhost.reset(); // or its dots hang over the title screen
    practicePanel.hide();
  };

  const practicePanel = new PracticePanel(appRoot, {
    onWind: (fraction, angle) => {
      if (session instanceof LocalMatchSession) session.engine.setPracticeWind(fraction, angle);
    },
    onReset: () => {
      const weapon = session?.view.selectedWeapon;
      restartSameSeed();
      if (weapon && session instanceof LocalMatchSession) session.engine.selectWeapon(weapon);
    },
    onSwitchView: () => startRange(lastMatchConfig?.seed, lastMatchConfig?.gameMode === 'side' ? 'classic' : 'side'),
    onNewGround: () => startRange(generateRandomSeed(), lastMatchConfig?.gameMode === 'side' ? 'side' : 'classic'),
  });

  const startRange = (seed: string | undefined, mode: 'classic' | 'side'): void => {
    previewGridDirty = true; // the last range may be full of craters
    startMatch(practiceConfig(seed ?? loadPracticeSeed(), mode));
  };

  const isLocalHost = (): boolean => {
    const room = networkClient.getRoomState();
    const localId = networkClient.getLocalPlayerId();
    return Boolean(room && localId && room.hostPlayerId === localId);
  };

  const getCurrentNetStatus = (): MatchHudNetStatus | null => {
    if (session?.mode !== 'online') return null;
    const roomCode = networkClient.getRoomCode() ?? '------';
    const connState = networkClient.getConnectionState();
    const isReconnecting = connState === 'reconnecting';
    const teamControllers: (string | null)[] = [];
    for (const player of networkClient.getRoomState()?.players ?? []) {
      if (player.connected && player.teamIndex !== null) {
        teamControllers[player.teamIndex] = player.name;
      }
    }
    return {
      roomCode,
      pingMs: networkClient.getPingMs(),
      bannerText: isReconnecting ? 'Connection lost — reconnecting...' : netBannerText,
      bannerWarn: isReconnecting ? true : netBannerWarn,
      teamControllers,
      watching: onlineRemoteView?.localTeamIndex === -1,
      watchers: (networkClient.getRoomState()?.players ?? []).filter((p) => p.watching).map((p) => p.name),
    };
  };

  const cancelSilentAutoRejoin = (): void => {
    if (!silentAutoRejoinInFlight) return;
    silentAutoRejoinInFlight = false;
    networkClient.disconnect(true);
  };

  const resetInputState = (): void => {
    setFreeLook(false);
    heldKeys.clear();
    spentKeys.clear();
    prevOwnTool = null;
    pendingJump = false;
    pendingBackflip = false;
    pendingLongJump = false;
    jumpTaps.reset();
    cameraTurnSpeed = 0;
    zoomLeft = 0;
    gunLock.reset();
    pointingPaused = false;
    fireReleaseSuppressed = false;
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;
    placementHoverHit = null;
    clearFortPlacement();
    dragState.active = false;
    dragState.pointerId = -1;
    dragState.button = -1;
    dragState.totalDist = 0;
  };

  const cancelActiveCharge = (): void => {
    const view = session?.view ?? null;
    if (!session || !view || !view.isCharging) return;
    session.cancelCharge();
    if (heldKeys.has('KeyF')) {
      fireReleaseSuppressed = true;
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
    // Always called next to effects.clear(): graves and death timelines are per match
    graveField.clear();
    deathAnims.clear();
  };

  const ensureBoardSize = (mapSize?: MapSizeId, baseWaterLevel?: number, gameMode?: GameMode, sea?: SeaDepth) => {
    const preset = getBoardPreset(gameMode, mapSize, sea);
    const targetWater = baseWaterLevel ?? preset.initialWaterLevel;
    const style = gameMode === 'side' ? 'side' : 'tabletop';
    const cur = diorama.getBoardSize();
    if (
      cur.sizeX !== preset.sizeX ||
      cur.sizeY !== preset.sizeY ||
      cur.sizeZ !== preset.sizeZ ||
      cur.style !== style
    ) {
      diorama.resizeBoard(preset.sizeX, preset.sizeY, preset.sizeZ, targetWater, style);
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
    activeCustomFortSlots = null;
    activeCustomWaterLevel = undefined;
    activeCustomMapId = undefined;
    activeCustomMapName = undefined;
    activeCustomBiome = undefined;
    activeCustomMapSize = undefined;
  };

  const isPointerLocked = (): boolean => {
    return document.pointerLockElement === diorama.canvas;
  };

  const requestPointerLockSafe = (): void => {
    try {
      const lockPromise = diorama.canvas.requestPointerLock?.() as Promise<void> | undefined;
      if (lockPromise && typeof lockPromise.catch === 'function') {
        void lockPromise.catch(() => {
          // Ignore async Pointer Lock rejections (e.g., WrongDocumentError / embedded webviews)
        });
      }
    } catch {
      // Ignore if Pointer Lock is unavailable
    }
  };

  /** Mouse-look movement of one pointer event; none just after locking, when browsers report a jump. */
  const lookDelta = (e: PointerEvent): { dx: number; dy: number } => {
    if (performance.now() - pointerLockedAtMs < POINTER_LOCK_SETTLE_MS) return { dx: 0, dy: 0 };
    return {
      dx: clamp(e.movementX, -POINTER_LOCK_MAX_DELTA, POINTER_LOCK_MAX_DELTA),
      dy: clamp(e.movementY, -POINTER_LOCK_MAX_DELTA, POINTER_LOCK_MAX_DELTA),
    };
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
    editorSession?.cancelBox();
    if (editorSession && (editorSculpting || creativeHoldButton !== null)) {
      editorSession.commitStroke();
    }
    editorSculpting = false;
    creativeHoldButton = null;
    creativeRepeatTimer = 0;
    editorFlattenY = null;
  };

  /** While picking a mirror half: the half under `point`, or null off the map. */
  const mirrorHalfAt = (point: Vec3 | undefined): MirrorKeep | null => {
    if (!editorSession || !point) return null;
    const { sizeX, sizeZ } = editorSession.grid;
    if (point.x < 0 || point.x > sizeX || point.z < 0 || point.z > sizeZ) return null;
    return point.x < sizeX / 2 ? 'low' : 'high';
  };

  const cancelEditorModes = (): void => {
    if (!editorSession) return;
    editorSession.cancelCapture();
    editorSession.mirrorPicking = false;
  };

  const setEditorCreativeMode = (enabled: boolean): void => {
    if (!editorSession || appMode !== 'editor') return;
    if (editorCreativeFly === enabled) return;
    if (enabled && editorSession.grid.strip) return; // a side view map is edited side on

    commitActiveEditorStroke();
    editorFastFly = false;
    wSprintActive = false;

    if (enabled) {
      editorSession.mirrorPicking = false;
      if (needsOrbitView(editorSession.tool)) {
        editorSession.tool = lastFlyTool;
      }
      editorCreativeFly = true;
      hybridCamera.setEditorFlyMode(true, editorSession.grid);
    } else {
      editorCreativeFly = false;
      lastFlyTool = editorSession.tool;
      exitPointerLockSafe();
      hybridCamera.setEditorFlyMode(false);
      editorRenderer.updateBlockCursor(false, null, null, editorSession.material);
    }
    editorHoverHit = null;
    diorama.setFogForViewDistance(enabled ? 0 : hybridCamera.getOrbitView().distance);
  };

  /** Pivot on the ground at the map centre. */
  const editorHomeTarget = (): Vec3 => {
    const { grid, waterLevel } = editorSession!;
    const x = grid.sizeX * 0.5;
    const z = grid.sizeZ * 0.5;
    return { x, y: Math.max(grid.getSurfaceY(x, z) + 1, waterLevel), z };
  };

  const recenterEditorCamera = (center: Vec3): void => {
    if (!editorSession) return;
    const { grid } = editorSession;
    if (grid.strip) {
      hybridCamera.setSideBoard(grid.sizeX, grid.sizeY, grid.planeZ);
      hybridCamera.setSideInset(216 / window.innerWidth); // the tool rail covers the left edge
      hybridCamera.frameBoard(center, diorama.camera.aspect);
      diorama.setFogForViewDistance(hybridCamera.getOrbitView().distance);
      return;
    }
    if (editorCreativeFly) {
      hybridCamera.setEditorFlyMode(false);
      hybridCamera.recenter(center);
      hybridCamera.update(diorama.camera, null, editorSession.grid, 0);
      hybridCamera.setEditorFlyMode(true, editorSession.grid);
    } else {
      hybridCamera.frameBoard(center, diorama.camera.aspect);
      diorama.setFogForViewDistance(hybridCamera.getOrbitView().distance);
    }
  };

  /** Not while flying, where the mouse aims, nor on a side view map, which is always square. */
  const squareUpEditorView = (): void => {
    if (editorSession && !editorSession.grid.strip && !editorCreativeFly) hybridCamera.squareUp();
  };

  const leaveEditorVisuals = (): void => {
    commitActiveEditorStroke();
    // An armed mirror pick or capture must not be waiting when the editor comes back
    cancelEditorModes();
    exitPointerLockSafe();
    editorCreativeFly = false;
    editorFastFly = false;
    wSprintActive = false;
    editorHoverHit = null;
    editorXrayEnabled = false;
    hybridCamera.setEditorFlyMode(false);
    editorRenderer.updateBlockCursor(false, null, null, VoxelMaterial.GRASS);
    editorRenderer.setFortHoverPreview(null, 'add', [], null, null);
    editorRenderer.setVisible(false);
    editorOverlay.setFortHoverHint(null);
    editorOverlay.hide();
    hybridCamera.setMinDistance(DEFAULT_MIN_CAMERA_DIST);
    diorama.setFogForViewDistance(0);
    diorama.fogTexture.setCutaway(false);
  };

  const buildPreviewIsland = (params: PreviewParams): void => {
    const resolvedCountryMap =
      params.gameMode !== 'forts' && params.preset === 'country'
        ? (params.resolvedCountryMap ?? resolveCountryMap(params.countryMap, [], params.seed))
        : undefined;
    previewParams = {
      seed: params.seed,
      preset: params.preset,
      biome: params.biome,
      mapSize: params.mapSize,
      gameMode: params.gameMode,
      fortTemplate: params.fortTemplate,
      teamCount: params.teamCount,
      ...(params.stripStyle ? { stripStyle: params.stripStyle } : {}),
      ropeAnchors: params.ropeAnchors,
      sea: params.sea,
      ...(params.countryMap
        ? {
            countryMap: {
              ...params.countryMap,
              countries: [...params.countryMap.countries],
            },
          }
        : {}),
      ...(resolvedCountryMap
        ? {
            resolvedCountryMap: {
              layout: resolvedCountryMap.layout,
              countries: [...resolvedCountryMap.countries],
            },
          }
        : {}),
    };

    if (
      appMode === 'setup' &&
      selectedSetupCustomMapId !== null &&
      activeCustomGridTemplate !== null
    ) {
      const mapSize = activeCustomMapSize ?? params.mapSize;
      const biome = activeCustomBiome ?? params.biome;
      const customPreset = ensureBoardSize(
        mapSize,
        activeCustomWaterLevel,
        activeCustomGridTemplate.strip ? 'side' : undefined,
      );
      const waterLevel = activeCustomWaterLevel ?? customPreset.initialWaterLevel;
      const clonedPreview =
        params.gameMode === 'forts' && activeCustomFortSlots && activeCustomFortSlots.length > 0
          ? stampPreviewFortsOnClone(
              activeCustomGridTemplate,
              activeCustomFortSlots,
              waterLevel,
              params.teamCount,
            )
          : activeCustomGridTemplate.clone();
      previewGrid = clonedPreview;
      previewCountryOwnerMask = null;
      previewGridDirty = true;
      diorama.mesher.setBiome(biome);
      clonedPreview.markAllDirty();
      diorama.mesher.syncDirtyChunks(clonedPreview);
      diorama.setWaterLevel(waterLevel, true);
      diorama.fogTexture.setEnabled(false);
      diorama.fogTexture.setCutaway(false);
      diorama.fogTexture.resetImmediate(null);
      return;
    }

    const sea = seaOf(params);
    const preset = ensureBoardSize(params.mapSize, undefined, params.gameMode, sea);
    diorama.mesher.setBiome(params.biome);
    let waterLevel = preset.initialWaterLevel;
    if (params.gameMode === 'side') {
      // Same seed and resolved style as MatchEngine will use at match start.
      previewGrid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip: true });
      generateStrip(previewGrid, {
        seed: params.seed,
        style: resolveStripStyle(params.stripStyle, params.seed),
        biome: params.biome,
        waterLevel,
        ropeAnchors: params.ropeAnchors,
        sea,
      });
      previewCountryOwnerMask = null;
    } else if (params.gameMode === 'forts') {
      const teamCount = clamp(Math.round(params.teamCount || 2), 2, 4);
      const arena = generateFortArena(
        params.seed,
        params.fortTemplate,
        params.biome,
        params.mapSize,
        teamCount,
        params.ropeAnchors,
        sea,
      );
      const fortPreviewSystem = new FortSystem(arena.slots, teamCount);
      fortPreviewSystem.initializeKeeps(arena.grid, arena.waterLevel);
      previewGrid = arena.grid;
      previewCountryOwnerMask = null;
      waterLevel = arena.waterLevel;
    } else {
      previewGrid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
      const genRes = generateIsland(previewGrid, {
        seed: params.seed,
        preset: params.preset,
        biome: params.biome,
        waterLevel: preset.initialWaterLevel,
        countryMap: resolvedCountryMap,
        ropeAnchors: params.ropeAnchors,
        sea,
      });
      previewCountryOwnerMask = genRes.countryOwnerMask;
    }
    diorama.mesher.syncDirtyChunks(previewGrid);
    diorama.setWaterLevel(waterLevel, true);
    diorama.fogTexture.setEnabled(false);
    diorama.fogTexture.setCutaway(false);
    diorama.fogTexture.resetImmediate(null);
    previewGridDirty = false;
  };

  const refreshSetupCustomMaps = (selectedId: string | null = selectedSetupCustomMapId): void => {
    const maps = mapLibrary.listMaps();
    const validSelected =
      selectedId !== null && maps.some((m) => m.id === selectedId) ? selectedId : null;
    setupOverlay.setCustomMaps(maps, validSelected);
    // The overlay refuses a map that does not fit its mode: take its word for what is picked
    selectedSetupCustomMapId = setupOverlay.getCurrentConfig().customMapId ?? null;
  };

  const loadSetupCustomMapPreview = (mapId: string): boolean => {
    const loaded = mapLibrary.loadMap(mapId);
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
    activeCustomFortSlots =
      loaded.map.fortSlots && loaded.map.fortSlots.length > 0
        ? cloneFortSlotDefs(loaded.map.fortSlots)
        : null;
    activeCustomWaterLevel = loaded.map.waterLevel;
    activeCustomMapId = loaded.map.id;
    activeCustomMapName = loaded.map.name;
    activeCustomBiome = loaded.map.biome;
    activeCustomMapSize = loaded.map.mapSize;

    previewCountryOwnerMask = null;
    buildPreviewIsland(setupOverlay.getPreviewParams());
    return true;
  };

  /**
   * Re-sync the shared library, then re-render only if the player is still in `mode`.
   * In setup, a selected map that vanished or changed on the server is reloaded so
   * nobody plays a stale or deleted map.
   */
  const refreshLibraryFor = (mode: AppMode): void => {
    const selectedBefore = selectedSetupCustomMapId;
    const updatedBefore = mapLibrary.listMaps().find((m) => m.id === selectedBefore)?.updatedAt;
    void Promise.all([countryLibrary.refresh(), teamLibrary.refresh()]).then(() => {
      if (mode === 'setup' && appMode === 'setup') setupOverlay.refreshTeamLibrary();
      if (mode === 'lobby' && appMode === 'lobby') lobbyOverlay.refreshTeamLibrary();
    });
    void mapLibrary.refresh().then(() => {
      if (appMode !== mode) return;
      if (mode === 'lobby') {
        lobbyOverlay.setCustomMaps(mapLibrary.listMaps());
        return;
      }
      const sel = selectedSetupCustomMapId;
      if (sel !== null && sel === selectedBefore) {
        const now = mapLibrary.listMaps().find((m) => m.id === sel);
        if (!now || now.updatedAt !== updatedBefore) {
          refreshSetupCustomMaps(sel); // it may be gone, or now be the other kind of map
          if (selectedSetupCustomMapId !== null) {
            loadSetupCustomMapPreview(sel);
          } else {
            clearCustomMapMatchTemplate();
            buildPreviewIsland(setupOverlay.getPreviewParams());
          }
          return;
        }
      }
      refreshSetupCustomMaps(selectedSetupCustomMapId);
    });
  };

  const syncAllUnitVisuals = (
    time: number,
    activeUnitOpacity: number,
    hideActiveIndicators = false,
    viewerTeam: number | null = null,
  ): void => {
    const view = session?.view ?? null;
    if (!view) return;
    const activeBuffs = {
      overcharge: view.damageMultiplier > 1,
      lowGravity: view.lowGravityActive,
    };

    const viewH = diorama.canvas.clientHeight || window.innerHeight || 1;
    const presentIds = new Set<string>();
    for (const unit of view.units) {
      presentIds.add(unit.id);
      let visual = unitVisuals.get(unit.id);
      if (!visual) {
        const teamColor = view.teams[unit.teamIndex]?.color ?? '#ffffff';
        const mesh = new CountryballMesh(unit.nationId, teamColor, BALL_SCALE, unit.skin);
        const nameplate = new NameplateSprite(unit.name, unit.hp, teamColor, fullHp(unit));
        unitGroup.add(mesh.root);
        unitGroup.add(nameplate.sprite);
        visual = { mesh, nameplate };
        unitVisuals.set(unit.id, visual);
      }

      if (unit.alive && deathAnims.delete(unit.id)) graveField.lift(unit.id); // back on the range
      const dying = deathAnims.get(unit.id);
      if (!unit.alive && dying && !dying.drowned && dying.t < DEATH_EYES_SECONDS) {
        visual.mesh.sync({ ...unit, alive: true, eyeState: 'dead' }, false, time, 1, true, {
          overcharge: false,
          lowGravity: false,
        });
        visual.nameplate.sprite.visible = false;
        continue;
      }

      const visibleByFog = view.fog.isUnitVisibleToTeam(viewerTeam, unit);
      if (!unit.alive || !visibleByFog) {
        visual.mesh.root.visible = false;
        visual.nameplate.sprite.visible = false;
        continue;
      }

      const isActive = unit.id === view.activeUnitId;
      const opacity = isActive ? activeUnitOpacity : 1.0;
      visual.mesh.sync(
        unit,
        isActive,
        time,
        opacity,
        isActive && hideActiveIndicators,
        activeBuffs,
      );

      // Seen from above, your own name tag and marker would sit right on the aim arrow
      const ownAim =
        isActive &&
        hybridCamera.mode === 'tabletop' &&
        view.phase === 'ACTING' &&
        view.isLocalPlayerControllingTurn() &&
        !isTargetNeeded();
      if (ownAim) visual.mesh.hideMarker();
      const showNameplate = !(isActive && hideActiveIndicators) && !ownAim;
      visual.nameplate.sprite.visible = showNameplate;
      if (showNameplate) {
        visual.nameplate.update(unit.hp, isActive, time, unit.pendingDamage);
        visual.nameplate.sprite.position.set(
          unit.pos.x,
          unit.pos.y + unit.capsuleHeight - UNIT_COLLISION_RADIUS + 0.25,
          unit.pos.z,
        );
        const plate = visual.nameplate;
        // The same size on screen in the scope as out of it, or it hides what is above the ball
        const plateK = hybridCamera.aimScale * nameplateScale(
          diorama.camera.position.distanceTo(plate.sprite.position) / hybridCamera.aimScale,
          diorama.camera.fov,
          viewH,
        );
        plate.setScale(plateK);
        visual.mesh.setIndicatorLift(1.8 * (plateK - 1));
      }
    }

    for (const [unitId, visual] of unitVisuals) {
      if (!presentIds.has(unitId)) {
        visual.mesh.root.visible = false;
        visual.nameplate.sprite.visible = false;
      }
    }
  };

  const raycastPlacementSurface = (
    clientX: number,
    clientY: number,
    includeUnits: boolean,
  ): PlacementRayHit | null => {
    const view = session?.view ?? null;
    if (!view) return null;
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

    if (view.grid.strip) {
      // Side View: every click target is a point on the strip's play plane
      const planePoint = clickToPlane(origin, dir, view.grid.planeZ);
      if (!planePoint) return null;
      if (getPlacementMode() === 'teleport') {
        return sideTeleportTarget(view.grid, planePoint);
      }
      return { point: planePoint, normal: { x: 0, y: 1, z: 0 } };
    }

    const voxelHit = raycastVoxels(view.grid, origin, dir, PLACEMENT_RAY_MAX_DIST);

    if (includeUnits) {
      const viewerTeam = view.getViewerTeamIndex();
      const visibleUnits = view.units.filter(
        (u) => u.alive && view.fog.isUnitVisibleToTeam(viewerTeam, u),
      );
      const maxUnitDist = voxelHit.hit ? voxelHit.distance : PLACEMENT_RAY_MAX_DIST;
      const unitHit = raycastUnits(
        visibleUnits,
        origin,
        dir,
        maxUnitDist,
        view.activeUnitId ?? undefined,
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

  const editableOrNull = (hit: PlacementRayHit): PlacementRayHit | null => {
    const v = hit.voxel ?? hit.point;
    return editorSession!.isEditableVoxelCoord(v.x, v.y, v.z) ? hit : null;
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

    if (editorSession.grid.strip) return editorSession.planeHit(origin, dir);

    // A cube drag stays on the plane of its first click and never falls back to the surface
    if (editorSession.strokePlaneLocked) {
      const planeHit = editorSession.strokePlaneHit(origin, dir, maxDist);
      return planeHit ? editableOrNull(planeHit) : null;
    }

    // Locked horizontal plane while actively dragging Flatten
    if (editorSession.tool === 'flatten' && editorFlattenY !== null) {
      return intersectHorizontalPlane(origin, dir, editorFlattenY, editorSession.grid, true, maxDist);
    }

    const voxelHit = raycastVoxels(editorSession.aimGrid, origin, dir, maxDist);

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
        return editableOrNull(seaHit);
      }
    }

    return voxelHit.hit
      ? editableOrNull({ point: voxelHit.point, normal: voxelHit.normal, voxel: voxelHit.voxel })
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
      editorSession.tool === 'box' ||
      isStampTool(editorSession.tool) ||
      editorSession.mirrorPicking ||
      isHillTool(editorSession.tool) ||
      editorSession.tool === 'flatten';
    return raycastEditorFromNdc(ndcX, ndcY, EDITOR_RAY_MAX_DIST, supportsSeaLevelPlane);
  };

  /** The camera ray under the pointer (the box preview may be dragged off the terrain). */
  const pointerRay = (clientX: number, clientY: number): { origin: Vec3; dir: Vec3 } | null => {
    const rect = diorama.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(pointerNdc, diorama.camera);
    const { origin, direction } = raycaster.ray;
    return { origin: { x: origin.x, y: origin.y, z: origin.z }, dir: { x: direction.x, y: direction.y, z: direction.z } };
  };

  /** The Spawn pin drawn under the pointer (Tabletop orbit only). */
  const drawnEditorPin = (clientX: number, clientY: number, hit: PlacementRayHit | null) => {
    if (!editorSession || editorCreativeFly) return null;
    const rect = diorama.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const eye = diorama.camera.position;
    const id = editorRenderer.pickSpawnPin(
      diorama.camera,
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
      hit && !hit.fromSeaPlane
        ? Math.hypot(hit.point.x - eye.x, hit.point.y - eye.y, hit.point.z - eye.z) + 0.5
        : Infinity,
    );
    return editorSession.spawns.find((pin) => pin.id === id) ?? null;
  };

  const raycastEditorCenter = (): PlacementRayHit | null => {
    if (!editorSession) return null;
    const maxDist = editorSession.singleBlock ? CREATIVE_BLOCK_REACH : CREATIVE_BRUSH_REACH;
    const supportsSeaLevelPlane =
      editorSession.tool === 'add' ||
      editorSession.tool === 'carve' ||
      editorSession.tool === 'box' ||
      isHillTool(editorSession.tool) ||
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
    if (session.singleBlock && (session.tool === 'add' || session.tool === 'carve')) {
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
    const center = session.brushCenter(hit.point, hit.normal);
    const camDir = getEditorCameraDir();
    session.applyDab(center, hit.normal, camDir, isInitialClick);
  };

  const executeCreativeAction = (button: 0 | 2, isInitialClick: boolean): void => {
    if (!editorSession) return;
    const tool = flyClickTool(editorSession.tool, button);
    const hit = raycastEditorCenter();
    editorHoverHit = hit;
    if (!hit || !tool) return;

    if (tool === 'spawn') {
      if (isInitialClick) {
        const res = editorSession.placeOrToggleSpawn(hit.point, hit.normal);
        if (res.action === 'rejected' && res.reason) {
          editorOverlay.showToast(res.reason, true);
        }
      }
      return;
    }

    const addsOrCarves = tool === 'add' || tool === 'carve';
    if (addsOrCarves && editorSession.singleBlock) {
      const { breakVoxel, placeVoxel } = computeBlockTargets(
        hit,
        editorSession.grid,
        editorSession.waterLevel,
      );
      if (tool === 'carve' && breakVoxel) {
        editorSession.breakSingleVoxel(breakVoxel.x, breakVoxel.y, breakVoxel.z);
      } else if (tool === 'add' && placeVoxel) {
        editorSession.placeSingleVoxel(
          placeVoxel.x,
          placeVoxel.y,
          placeVoxel.z,
          hybridCamera.getEditorFlyPosition(),
        );
      }
    } else {
      const prevTool = editorSession.tool;
      editorSession.tool = tool;
      try {
        if (isInitialClick && addsOrCarves) editorSession.lockStrokePlane(hit);
        applyEditorDabAtHit(editorSession, hit, isInitialClick);
      } finally {
        editorSession.tool = prevTool;
      }
    }

    diorama.mesher.syncDirtyChunks(editorSession.grid);
  };

  /** A box on a side view map is dragged to its height, so it has nothing to step. */
  const setsBoxHeight = (s: EditorSession): boolean => s.tool === 'box' && !s.grid.strip;

  /** One block bigger or smaller: the brush, or the height of a Box. */
  const stepEditorSize = (step: 1 | -1): void => {
    if (!editorSession) return;
    if (setsBoxHeight(editorSession)) {
      editorSession.boxHeight = clamp(editorSession.boxHeight + step, 1, 40);
    } else if (toolHasSize(editorSession.tool)) {
      editorSession.radius = clamp(editorSession.radius + step * 0.5, 0.5, 10);
    }
  };
  const wheelStep = createWheelStepper();

  const stepEditorMaterial = (step: 1 | -1): void => {
    if (!editorSession) return;
    const curIdx = Math.max(0, EDITOR_MATERIALS.indexOf(editorSession.material));
    const nextIdx = (curIdx + step + EDITOR_MATERIALS.length) % EDITOR_MATERIALS.length;
    editorSession.material = EDITOR_MATERIALS[nextIdx];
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

  /** The board for the editor's map: a side view map has its own sizes and backdrop. */
  const ensureEditorBoard = (s: EditorSession) =>
    ensureBoardSize(s.mapSize, s.waterLevel, s.grid.strip ? 'side' : undefined);

  /** Rebuilds the board for the session's current size and recentres the camera. */
  const refreshEditorBoard = () => {
    const session = editorSession!;
    if (session.grid.strip) {
      setEditorCreativeMode(false);
      editorXrayEnabled = false;
      diorama.fogTexture.setCutaway(false);
    }
    const preset = ensureEditorBoard(session);
    diorama.mesher.setBiome(session.biome);
    session.grid.markAllDirty();
    diorama.mesher.syncDirtyChunks(session.grid);
    diorama.setWaterLevel(session.waterLevel, true);
    recenterEditorCamera(editorHomeTarget());
    editorHoverHit = null;
    editorFlattenY = null;
    return preset;
  };

  const performEditorUndo = (): void => {
    if (!editorSession) return;
    const res = editorSession.undo();
    if (!res.applied) return;
    if (res.sizeChanged) {
      refreshEditorBoard();
    } else if (res.gridChanged) {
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
    if (res.sizeChanged) {
      refreshEditorBoard();
    } else if (res.gridChanged) {
      diorama.mesher.setBiome(editorSession.biome);
      diorama.mesher.syncDirtyChunks(editorSession.grid);
    }
    if (res.waterChanged) {
      diorama.setBaseWaterLevel(editorSession.waterLevel);
      diorama.setWaterLevel(editorSession.waterLevel, true);
    }
  };

  const { save: saveEditorMap, confirmLeave: confirmLeaveEditor } = createEditorSaveFlow({
    session: () => editorSession,
    saveMap: (m) => mapLibrary.saveMap(m),
    newMapId: generateMapId,
    clearDraft: () => draftStore.clear(),
    // editorOverlay is declared further down, so these stay arrow wrappers.
    toast: (m, e) => editorOverlay.showToast(m, e),
    askChoice: (m, c, cb) => editorOverlay.askChoice(m, c, cb),
    onSaved: () => {
      if (appMode === 'setup') refreshSetupCustomMaps(selectedSetupCustomMapId);
    },
  });

  const DRAFT_FAILED_TOAST = "Autosave failed: the browser's storage is full or blocked.";
  let draftSaveFailed = false;

  /** Autosave unsaved editor work to the draft slot (no-op when clean). */
  const saveEditorDraft = (): void => {
    if (!editorSession?.dirty) return;
    editorSession.commitStroke();
    draftSaveFailed = !draftStore.save(
      editorSession.toCustomMapData(editorSession.mapId ?? UNSAVED_DRAFT_ID),
    );
    if (draftSaveFailed) editorOverlay.showToast(DRAFT_FAILED_TOAST, true);
  };

  /** Every discard of the live editor session goes through here so dirty work survives as a draft. */
  const dropEditorSession = (): void => {
    saveEditorDraft();
    editorSession = null;
    editorReturnView = null;
  };

  window.addEventListener('beforeunload', (e) => {
    if (!editorSession?.dirty) return;
    saveEditorDraft();
    e.preventDefault();
    e.returnValue = '';
  });
  window.addEventListener('pagehide', () => {
    fortRenderer.dispose();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveEditorDraft();
    // The warning raised while hidden has expired unseen: show it again.
    else if (draftSaveFailed && editorSession?.dirty) editorOverlay.showToast(DRAFT_FAILED_TOAST, true);
  });

  const applyPostWeaponSelect = (weaponId?: WeaponId): void => {
    clearFortPlacement();
    matchHud.closeFortBuildTray();
    const view = session?.view ?? null;
    if (!view) return;
    const targetWeapon = weaponId ?? view.selectedWeapon;
    if (isTabletopForcedWeapon(targetWeapon, view.grid.strip)) {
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
    const view = session?.view ?? null;
    if (!view || viewerTeam === null) return true;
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
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'BUFF_ACTIVATED': {
        if (ev.teamIndex === viewerTeam) return true;
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'DISASTER_WARNING':
        return ev.ownerTeamIndex === viewerTeam || view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'OBELISK_SLAM':
      case 'LASER_TICK':
      case 'BOMB_EMBEDDED':
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'EARTHQUAKE_TICK':
      case 'NUKE_DETONATED':
      case 'FORT_KEEP_DESTROYED':
      case 'FORT_WONDER_TICK':
        return true;
      case 'FORT_DEPOT_RESUPPLY':
        return ev.teamIndex === viewerTeam;
      case 'FORT_BUILDING_BUILT':
      case 'FORT_BUILDING_REPAIRED':
      case 'FORT_BUILDING_DAMAGED':
      case 'FORT_BUILDING_COLLAPSED':
        return ev.teamIndex === viewerTeam || view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'FORT_TURRET_FIRE':
        return (
          ev.teamIndex === viewerTeam ||
          view.fog.isPointVisible(viewerTeam, ev.from) ||
          view.fog.isPointVisible(viewerTeam, ev.targetPos)
        );
      case 'SHOTGUN_TRACE':
      case 'SNIPER_TRACE':
      case 'SMG_TRACE':
        return (
          view.fog.isPointVisible(viewerTeam, ev.from) ||
          view.fog.isPointVisible(viewerTeam, ev.to)
        );
      case 'TELEPORT': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return (
          view.fog.isPointVisible(viewerTeam, ev.from) ||
          view.fog.isPointVisible(viewerTeam, ev.to)
        );
      }
      case 'TOOL_TICK':
      case 'MELEE_STRIKE': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'BAT_SWING':
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'FIRE_TICK':
      case 'POISON_TICK':
      case 'CHUTE_DEPLOYED':
      case 'UNIT_THAWED': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return u
          ? view.fog.isUnitVisibleToTeam(viewerTeam, u)
          : view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'UNIT_DAMAGED':
      case 'UNIT_DROWNED':
      case 'SPEECH': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return u
          ? view.fog.isPointVisible(viewerTeam, u.pos)
          : ev.type !== 'SPEECH' && view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      default:
        return true;
    }
  };

  const processSimEvents = (events: readonly SimEvent[]): void => {
    if (events.length === 0) return;

    const view = session?.view ?? null;
    const viewerTeam = view ? view.getViewerTeamIndex() : null;
    const visibleEvents =
      viewerTeam === null
        ? events
        : events.filter((ev) => isSimEventVisuallyRevealed(ev, viewerTeam));

    effects.handleEvents(visibleEvents);
    fortRenderer.handleEvents(visibleEvents);
    sound.handleEvents(visibleEvents, view?.config.teams);

    let fortTerrainDirty = false;
    for (const ev of events) {
      if (
        ev.type === 'FORT_BUILDING_BUILT' ||
        ev.type === 'FORT_BUILDING_REPAIRED' ||
        ev.type === 'FORT_BUILDING_COLLAPSED' ||
        ev.type === 'FORT_KEEP_DESTROYED'
      ) {
        fortTerrainDirty = true;
      }

      if (ev.type === 'TURN_STARTED') {
        wasCpuThinking = false;
        placementHoverHit = null;
        clearFortPlacement();
        matchHud.closeFortBuildTray();
        effects.setSuperStrikePreview(false, null, null);
        bridgeYaw = 0;
        bridgeShapeIdx = 0;
        pendingAimDeltaYaw = 0;
        pendingAimDeltaPitch = 0;
        if (view) forceTabletopIfNeeded(view);
        continue;
      }

      if (!isSimEventVisuallyRevealed(ev, viewerTeam)) {
        continue;
      }

      switch (ev.type) {
        case 'JUMP': {
          if (ev.flipUnitId) unitVisuals.get(ev.flipUnitId)?.mesh.playBackflip();
          break;
        }
        case 'EXPLOSION': {
          hybridCamera.focusExplosion(ev.pos);
          const shake = ev.radius >= 10 ? 1.6 : clamp(ev.radius * 0.16, 0.38, 1.25);
          hybridCamera.addShake(shake);
          graveField.knock(ev.pos, ev.radius);
          break;
        }
        case 'EARTHQUAKE_TICK': {
          hybridCamera.addShake(0.35);
          break;
        }
        case 'OBELISK_SLAM': {
          hybridCamera.addShake(0.8);
          break;
        }
        case 'BOMB_EMBEDDED': {
          hybridCamera.addShake(0.2);
          break;
        }
        case 'NUKE_DETONATED': {
          hybridCamera.addShake(1.2);
          break;
        }
        case 'FORT_BUILDING_COLLAPSED': {
          if (ev.kind !== 'keep') {
            hybridCamera.addShake(0.9);
          }
          break;
        }
        case 'FORT_KEEP_DESTROYED': {
          hybridCamera.addShake(1.5);
          matchHud.markKeepDestroyed(ev.teamIndex);
          const teamName = view?.teams[ev.teamIndex]?.name ?? `Team ${ev.teamIndex + 1}`;
          matchHud.showSiegeToast(`${teamName} KEEP DESTROYED!`, 'danger');
          break;
        }
        case 'FORT_WONDER_TICK': {
          const teamName = view?.teams[ev.teamIndex]?.name ?? `Team ${ev.teamIndex + 1}`;
          const msg =
            ev.turnsLeft > 0
              ? `${teamName} WONDER · ${ev.turnsLeft} TURNS TO VICTORY!`
              : `${teamName} WONDER VICTORY!`;
          matchHud.showSiegeToast(msg, 'gold');
          break;
        }
        case 'FORT_DEPOT_RESUPPLY': {
          const names = ev.weaponIds.map((id) => WEAPONS[id]?.shortName ?? WEAPONS[id]?.name ?? id);
          if (names.length > 0) {
            matchHud.showSiegeToast(`Supply Depot: +${names.join(', ')}`, 'info');
          }
          break;
        }
        case 'UNIT_DAMAGED':
        case 'UNIT_DROWNED': {
          if ((ev.type === 'UNIT_DROWNED' || ev.killed) && !deathAnims.has(ev.unitId)) {
            deathAnims.set(ev.unitId, {
              t: 0,
              drowned: ev.type === 'UNIT_DROWNED',
              poofed: false,
              pos: { ...ev.pos },
              viewer: viewerTeam, // the viewer who saw the kill; the poof lands 0.3 s later, possibly after the turn switched
            });
          }
          break;
        }
        case 'WEAPON_FIRED': {
          if (view) shotGhost.fired(ev.unitId, ev.weaponId, view.turnCount);
          break;
        }
        case 'SPEECH': {
          // muting hides what other players say, never your own or the balls' own chatter
          if (ev.phrase && loadPhrasesMuted()) {
            const speaker = view?.units.find((u) => u.id === ev.unitId);
            if (speaker?.teamIndex !== onlineRemoteView?.localTeamIndex) break;
          }
          speechBubbles.push(ev.unitId, ev.text, ev.teamColor);
          // the bubble of an off-screen ball can end up behind the HUD, so say it up top too
          if (ev.phrase) {
            const speaker = view?.units.find((u) => u.id === ev.unitId);
            const team = speaker && view?.teams[speaker.teamIndex];
            if (team) matchHud.showSiegeToast(`${team.name}: ${ev.text}`);
          }
          break;
        }
        default:
          break;
      }
    }

    if (fortTerrainDirty && view) {
      diorama.mesher.syncDirtyChunks(view.grid);
    }
  };

  // Ghosts spawned under the sea would never visibly clear it
  const surfacePos = (pos: { x: number; y: number; z: number }, waterLevel: number) => ({
    x: pos.x,
    y: Math.max(pos.y, waterLevel),
    z: pos.z,
  });

  const updateDeathsAndGraves = (view: MatchView, dt: number): void => {
    const viewer = view.getViewerTeamIndex();
    let fireworks = false;
    for (const [unitId, anim] of deathAnims) {
      anim.t += dt;
      // A ball off the map is gone at once, so its fireworks don't wait for the X eyes
      if (anim.poofed || (!anim.drowned && anim.t < DEATH_EYES_SECONDS)) continue;
      anim.poofed = true;
      const unit = view.units.find((u) => u.id === unitId);
      const palette = unit ? getFlagPalette(unit.nationId) : [];
      const teamColor = (unit && view.teams[unit.teamIndex]?.color) || '#ffffff';
      const colors = palette.length > 0 ? palette : [teamColor, '#ffffff'];
      if (anim.drowned) {
        const pos = surfacePos(anim.pos, view.waterLevel);
        effects.spawnFireworksVfx(pos, colors);
        effects.spawnGhostVfx(pos);
        fireworks = true;
        continue;
      }
      effects.spawnDeathPoofVfx(anim.pos, colors);
      sound.playDeathPoof();
      const look = unit && graveLook(view.config.teams[unit.teamIndex], unit.nationId);
      if (!graveField.add(unitId, anim.pos, view.grid, view.waterLevel, true, look, anim.viewer)) {
        effects.spawnGhostVfx(surfacePos(anim.pos, view.waterLevel));
      }
    }

    if (fireworks) sound.playFireworks(FIREWORK_DELAYS); // once, however many balls the sea took this frame

    // Deaths the viewer never saw (e.g. in fog) get a quiet grave once their spot is visible
    for (const unit of view.units) {
      if (
        !unit.alive &&
        !deathAnims.has(unit.id) &&
        !graveField.has(unit.id) &&
        (viewer === null || view.fog.isPointVisible(viewer, unit.pos))
      ) {
        const look = graveLook(view.config.teams[unit.teamIndex], unit.nationId);
        graveField.add(unit.id, unit.pos, view.grid, view.waterLevel, false, look, viewer);
        // Handled once, so a grave knocked away and sunk does not pop back at the death spot
        deathAnims.set(unit.id, { t: DEATH_EYES_SECONDS, drowned: false, poofed: true, pos: { ...unit.pos }, viewer });
      }
    }

    graveField.syncVisibility(viewer, (p) => view.fog.isPointVisible(viewer, p));

    for (const { pos } of graveField.update(dt, view.grid, view.waterLevel).landed) {
      effects.spawnGhostVfx(pos);
      sound.playGraveThud();
      hybridCamera.addShake(0.15);
    }
  };

  /** A match started from the Level Editor, whose map is still open behind it. */
  const inTestMatch = (): boolean =>
    returnToEditorAfterMatch && editorSession !== null && session !== null && session.mode !== 'online';

  const openPauseMenu = (): void => {
    const view = session?.view ?? null;
    if (!session || !view || view.phase === 'MATCH_OVER' || endOverlay.isOpen()) return;
    paused = true;
    clearFortPlacement();
    matchHud.closeFortBuildTray();
    matchHud.closeArsenalDrawer();
    resetInputState();
    sound.updateChargeHum(false, 0);
    const isOnline = session.mode === 'online';
    const isCustomMap =
      !isOnline &&
      Boolean(
        returnToEditorAfterMatch ||
          view.config.customMapId ||
          view.config.customMapName ||
          activeCustomGridTemplate !== null ||
          editorSession !== null,
      );
    endOverlay.showPause(sound.getVolume(), sound.isMuted(), isCustomMap, {
      isOnline,
      shotGhost: shotGhostOn,
      testMatch: inTestMatch(),
    });
  };

  const resumeMatch = (): void => {
    if (!session) return;
    paused = false;
    simAccumulator = 0;
    endOverlay.hide();
  };

  const syncLobbyPreview = (room: RoomStatePayload): void => {
    if (room.customMapSummary === null) {
      lobbyCustomMapPreviewId = null;
      const cfg = room.configSummary;
      const teamCount = room.teamSlots.length;
      const resolvedCountryMap =
        cfg.gameMode !== 'forts' && cfg.preset === 'country'
          ? resolveCountryMap(cfg.countryMap, room.teamSlots, cfg.seed)
          : undefined;
      const key = lobbyPreviewKey(cfg, teamCount, countryMapKey(resolvedCountryMap));
      if (key === lastLobbyPreviewKey) return;
      lastLobbyPreviewKey = key;
      buildPreviewIsland({
        preset: cfg.preset,
        biome: cfg.biome,
        mapSize: cfg.mapSize,
        seed: cfg.seed,
        gameMode: cfg.gameMode,
        fortTemplate: cfg.fortTemplate,
        teamCount,
        ...(cfg.gameMode === 'side' ? { stripStyle: cfg.stripStyle } : {}),
        ropeAnchors: cfg.ropeAnchors,
        sea: cfg.sea,
        ...(cfg.countryMap ? { countryMap: cfg.countryMap } : {}),
        ...(resolvedCountryMap ? { resolvedCountryMap } : {}),
      });
      return;
    }

    const custom = room.customMapSummary;
    const key = `custom:${custom.name}|${custom.biome}|${custom.mapSize}|${custom.waterLevel}|${room.configSummary.gameMode}|${room.teamSlots.length}|${lobbyCustomMapPreviewId ?? ''}`;
    if (key === lastLobbyPreviewKey) return;
    lastLobbyPreviewKey = key;

    if (lobbyCustomMapPreviewId !== null) {
      const loaded = mapLibrary.loadMap(lobbyCustomMapPreviewId);
      if (
        loaded.ok &&
        loaded.map.name === custom.name &&
        loaded.map.biome === custom.biome &&
        loaded.map.mapSize === custom.mapSize &&
        loaded.map.view === custom.view
      ) {
        const lobbyPreviewGrid =
          room.configSummary.gameMode === 'forts' &&
          loaded.map.fortSlots &&
          loaded.map.fortSlots.length > 0
            ? stampPreviewFortsOnClone(
                loaded.grid,
                loaded.map.fortSlots,
                loaded.map.waterLevel,
                room.teamSlots.length,
              )
            : loaded.grid.clone();
        previewGrid = lobbyPreviewGrid;
        previewGridDirty = true;
        ensureBoardSize(loaded.map.mapSize, loaded.map.waterLevel, loaded.map.view);
        diorama.mesher.setBiome(loaded.map.biome);
        lobbyPreviewGrid.markAllDirty();
        diorama.mesher.syncDirtyChunks(lobbyPreviewGrid);
        diorama.setWaterLevel(loaded.map.waterLevel, true);
        diorama.fogTexture.setEnabled(false);
        diorama.fogTexture.setCutaway(false);
        diorama.fogTexture.resetImmediate(null);
        return;
      }
    }

    const fallbackResolved =
      room.configSummary.preset === 'country'
        ? resolveCountryMap(room.configSummary.countryMap, room.teamSlots, room.configSummary.seed)
        : undefined;
    buildPreviewIsland({
      preset: room.configSummary.preset,
      biome: custom.biome,
      mapSize: custom.mapSize,
      seed: room.configSummary.seed,
      gameMode: custom.view ?? 'classic',
      fortTemplate: room.configSummary.fortTemplate,
      teamCount: room.teamSlots.length,
      ...(custom.view === 'side' ? { stripStyle: room.configSummary.stripStyle } : {}),
      ...(room.configSummary.countryMap ? { countryMap: room.configSummary.countryMap } : {}),
      ...(fallbackResolved ? { resolvedCountryMap: fallbackResolved } : {}),
    });
  };

  const connectAndSend = (
    serverUrl: string | undefined,
    onConnected: () => void,
    opts?: { silent?: boolean; connectingText?: string },
  ): void => {
    if (!opts?.silent) {
      lobbyOverlay.setConnectionStatus(opts?.connectingText ?? 'Connecting...', false);
    }
    void networkClient
      .connect(serverUrl)
      .then(() => {
        onConnected();
      })
      .catch(() => {
        if (opts?.silent) {
          silentAutoRejoinInFlight = false;
        }
      });
  };

  const openLobbyMode = (
    prefillJoinCode?: string | null,
    activeRoom: RoomStatePayload | null = null,
  ): void => {
    cancelSilentAutoRejoin();
    editorSession?.commitStroke();
    leaveEditorVisuals();
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    matchHud.hide();
    setupOverlay.hide();
    resetInputState();

    clearMatchSession();
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
    clearNetBanner();

    appMode = 'lobby';
    lastLobbyPreviewKey = null;
    hybridCamera.setSetupPreview(true);
    lobbyOverlay.setCustomMaps(mapLibrary.listMaps());
    refreshLibraryFor('lobby');
    const currentRoom = activeRoom && networkClient.isConnected() ? activeRoom : null;
    lobbyRoomActive = currentRoom !== null;
    lobbyOverlay.syncRoomState(
      currentRoom,
      currentRoom ? networkClient.getLocalPlayerId() : null,
    );
    if (currentRoom === null) {
      lobbyOverlay.setConnectionStatus('', false);
    } else {
      lobbyOverlay.setConnectionStatus('Connected', false);
      syncLobbyPreview(currentRoom);
    }
    lobbyOverlay.show(prefillJoinCode);
  };

  const returnToOnlineLobby = (room: RoomStatePayload): void => {
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    matchHud.hide();
    setupOverlay.hide();
    resetInputState();

    clearMatchSession();
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
    clearNetBanner();

    appMode = 'lobby';
    lobbyRoomActive = true;
    lastLobbyPreviewKey = null;
    previewGridDirty = true;
    hybridCamera.setSetupPreview(true);
    lobbyOverlay.setCustomMaps(mapLibrary.listMaps());
    refreshLibraryFor('lobby');
    lobbyOverlay.syncRoomState(room, networkClient.getLocalPlayerId());
    lobbyOverlay.setConnectionStatus('Connected', false);
    lobbyOverlay.show();
    syncLobbyPreview(room);
  };

  const enterEditorMode = (
    fromCustomMapId?: string | null,
    initialToast?: { msg: string; isError?: boolean },
  ): void => {
    const reusesLive =
      editorSession !== null &&
      (fromCustomMapId === undefined ||
        (typeof fromCustomMapId === 'string' && editorSession.mapId === fromCustomMapId));
    const draft = reusesLive ? null : draftStore.load();
    if (draft) {
      editorOverlay.askChoice(
        `Resume your unsaved map \u201C${draft.map.name}\u201D?`,
        [
          { id: 'resume', label: 'Resume', primary: true },
          { id: 'discard', label: 'Discard' },
        ],
        (id) => {
          if (id === 'resume') {
            const resumed = EditorSession.fromCustomMap(draft.map, draft.grid);
            if (draft.map.id === UNSAVED_DRAFT_ID) resumed.mapId = null;
            resumed.dirty = true;
            editorSession = resumed;
            enterEditorMode();
          } else {
            draftStore.clear();
            enterEditorMode(fromCustomMapId, initialToast);
          }
        },
      );
      return;
    }
    cancelSilentAutoRejoin();
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    matchHud.hide();
    endOverlay.hide();
    setupOverlay.hide();
    lobbyOverlay.hide();
    resetInputState();

    clearMatchSession();
    clearNetBanner();
    lobbyRoomActive = false;
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;

    const editorCountryMap = previewParams.resolvedCountryMap ?? previewParams.countryMap;
    let toast = initialToast;

    if (fromCustomMapId === undefined && editorSession !== null) {
      // Reuse preserved live EditorSession (unsaved edits + Undo/Redo intact)
    } else if (typeof fromCustomMapId === 'string' && fromCustomMapId.length > 0) {
      if (editorSession !== null && editorSession.mapId === fromCustomMapId) {
        // Reuse preserved live EditorSession for the same map ID
      } else {
        const loaded = mapLibrary.loadMap(fromCustomMapId);
        if (loaded.ok) {
          editorSession = EditorSession.fromCustomMap(loaded.map, loaded.grid);
        } else {
          const fallbackPreset = getMapSizePreset(previewParams.mapSize);
          editorSession = new EditorSession({
            mapSize: previewParams.mapSize,
            biome: previewParams.biome,
            preset: previewParams.preset,
            countryMap: editorCountryMap,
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
        countryMap: editorCountryMap,
        seed: previewParams.seed,
        starter: 'procedural',
        waterLevel: preset.initialWaterLevel,
        name: 'Untitled Island',
        grid: hasCleanPreview ? previewGrid.clone() : undefined,
      });
    }

    const activeEditor = editorSession;
    returnToEditorAfterMatch = false;
    editorOverlay.setTeamSizes(setupOverlay.getCurrentConfig().teams.map((t) => t.nations.length));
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

    ensureEditorBoard(activeEditor);
    diorama.mesher.setBiome(activeEditor.biome);
    activeEditor.grid.markAllDirty();
    diorama.mesher.syncDirtyChunks(activeEditor.grid);
    diorama.setWaterLevel(activeEditor.waterLevel, true);
    diorama.fogTexture.setEnabled(false);
    diorama.fogTexture.setCutaway(false);
    diorama.fogTexture.resetImmediate(null);

    hybridCamera.setSetupPreview(false);
    hybridCamera.setEditorFlyMode(false);
    hybridCamera.setMode('tabletop');
    hybridCamera.setMinDistance(EDITOR_MIN_CAMERA_DIST);
    // Frame first: it raises the zoom limit a saved zoomed-out view needs
    recenterEditorCamera(editorHomeTarget());
    if (editorReturnView?.session === activeEditor) {
      hybridCamera.restoreOrbitView(editorReturnView.view);
      diorama.setFogForViewDistance(editorReturnView.view.distance);
    }
    editorReturnView = null;

    editorRenderer.setVisible(true);
    editorRenderer.updateBoxPreview(null);
    editorRenderer.updateObjectPreview(null, null, 'temperate');
    editorRenderer.updateMirrorGuide(null);
    editorRenderer.updateBlockCursor(false, null, null, activeEditor.material);
    editorRenderer.updateBrushCursor(
      false,
      null,
      activeEditor.shape,
      activeEditor.radius,
      activeEditor.tool,
      activeEditor.material,
      null,
    );
    editorRenderer.syncSpawnPins(
      activeEditor.spawns,
      (pin) => activeEditor.validateSpawnPin(pin),
      null,
      elapsedTime,
      diorama.camera.position,
    );
    editorRenderer.syncFortMarkers(
      activeEditor.fortSlots,
      activeEditor.fortSlotsVersion,
      activeEditor.getFortValidation(),
      activeEditor.fortBridgeSourceId,
      elapsedTime,
    );
    editorRenderer.setFortHoverPreview(
      null,
      activeEditor.tool,
      activeEditor.fortSlots,
      activeEditor.fortBridgeSourceId,
      null,
    );
    editorOverlay.setFortHoverHint(null);

    editorOverlay.setTerrainSelection(previewParams.preset, editorCountryMap);
    editorOverlay.setObjects(objectLibrary.list());
    editorOverlay.show();
    editorOverlay.sync(activeEditor, editorXrayEnabled, null, false, false, false);
    if (toast) {
      editorOverlay.showToast(toast.msg, toast.isError);
    }
  };

  const initMatchPresentation = (activeSession: ActiveMatchSession): void => {
    const view = activeSession.view;

    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    setupOverlay.hide();
    lobbyOverlay.hide();
    resetInputState();

    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    airstrikeSweepYaw = 0;
    bridgeYaw = 0;
    bridgeShapeIdx = 0;
    simAccumulator = 0;
    renderInterp.reset();

    diorama.fogTexture.setCutaway(false);
    matchHud.closeArsenalDrawer();
    matchHud.closeFortBuildTray();
    matchHud.resetForNewMatch();

    // Drain initial turn-start event cleanly
    const initialEvents = activeSession.drainEvents?.() ?? [];
    if (initialEvents.length > 0) {
      processSimEvents(initialEvents);
    }

    const viewerTeam = view.getViewerTeamIndex();
    lastViewerTeamIndex = viewerTeam;
    diorama.fogTexture.setEnabled(viewerTeam !== null);
    diorama.fogTexture.setTerrainOutline(view.forts === null);
    diorama.fogTexture.resetImmediate(viewerTeam !== null ? view.fog.getGrid(viewerTeam) : null);

    hybridCamera.setSetupPreview(false);
    hybridCamera.setMode('tabletop');
    hybridCamera.resetOrbit();
    if (view.grid.strip) {
      // Side View offers only the side camera (until the next board)
      hybridCamera.setSideBoard(view.grid.sizeX, view.grid.sizeY, view.grid.planeZ);
    }
    const active = view.getActiveUnit();
    if (active && view.fog.isUnitVisibleToTeam(viewerTeam, active)) {
      hybridCamera.recenter(active.pos);
    } else {
      const fallbackTeam = viewerTeam ?? view.getLocalTeamIndex();
      const ownUnit =
        fallbackTeam !== null
          ? view.units.find((u) => u.alive && u.teamIndex === fallbackTeam)
          : view.units.find((u) => u.alive);
      if (ownUnit) {
        hybridCamera.recenter(ownUnit.pos);
      }
    }

    diorama.setWaterLevel(view.waterLevel, true);
    syncAllUnitVisuals(elapsedTime, 1.0, false, viewerTeam);
    effects.syncEntities(view, elapsedTime, false, viewerTeam);
    fortRenderer.sync(view, elapsedTime, viewerTeam, null);
    shotGhost.reset();

    matchHud.show(inTestMatch());
    matchHud.update(
      view,
      hybridCamera.mode,
      sound.isMuted(),
      false,
      null,
      getCurrentBridgeShape(),
      getCurrentNetStatus(),
    );
  };

  const preloadTeamClips = (teams: readonly TeamConfig[]): void => {
    const urls: string[] = [];
    for (const t of teams) {
      if (t.media?.victory) urls.push(assetUrl(t.media.victory));
      if (t.media?.loser) urls.push(assetUrl(t.media.loser));
      for (const file of [soundFileUrl(t.victorySound ?? 'fanfare'), soundFileUrl(t.loserSound ?? 'trombone')]) {
        if (file) urls.push(file);
      }
    }
    sound.preloadClips(urls);
  };

  const startPracticeControls = (config: MatchConfig): void => {
    if (!config.practice || !(session instanceof LocalMatchSession)) return;
    savePracticeSeed(config.seed); // the ground you come back to, however you got to it
    session.engine.setPracticeWind(practicePanel.wind.fraction, practicePanel.wind.angle);
    practicePanel.show(config.gameMode === 'side');
  };

  const startMatch = (config: MatchConfig, customGrid?: VoxelGrid): void => {
    cancelSilentAutoRejoin();
    sound.unlock();
    leaveEditorVisuals();
    clearMatchSession();
    clearNetBanner();
    lobbyRoomActive = false;
    appMode = 'match';

    const safeConfig = cloneMatchConfig(config);
    lastMatchConfig = safeConfig;
    preloadTeamClips(safeConfig.teams);

    // Board & voxel grid handoff (custom map clone vs Forts arena vs zero-stutter Setup preview reuse)
    const sea = seaOf(safeConfig);
    const preset = ensureBoardSize(safeConfig.mapSize, safeConfig.customWaterLevel, safeConfig.gameMode, sea);

    if ((safeConfig.gameMode === 'forts' || safeConfig.gameMode === 'side') && !customGrid) {
      const localEngine = new MatchEngine(safeConfig);
      diorama.mesher.setBiome(safeConfig.biome);
      localEngine.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(localEngine.grid);
      previewGrid = localEngine.grid;
      previewParams = {
        seed: safeConfig.seed,
        preset: safeConfig.preset,
        biome: safeConfig.biome,
        mapSize: preset.id,
        gameMode: safeConfig.gameMode,
        fortTemplate: safeConfig.fortTemplate ?? 'twin_citadels',
        teamCount: safeConfig.teams.length,
        ...(safeConfig.stripStyle ? { stripStyle: safeConfig.stripStyle } : {}),
        ropeAnchors: safeConfig.ropeAnchors,
        sea,
      };
      previewGridDirty = true;
      session = new LocalMatchSession(localEngine);
      initMatchPresentation(session);
      startPracticeControls(safeConfig);
      return;
    }

    let matchGrid: VoxelGrid;
    let matchOwnerMask: Int8Array | null = null;

    if (customGrid) {
      matchGrid = customGrid === activeCustomGridTemplate ? customGrid.clone() : customGrid;
      previewGridDirty = true;
      previewCountryOwnerMask = null;
    } else {
      const targetResolvedCountry =
        safeConfig.preset === 'country'
          ? resolveCountryMap(safeConfig.countryMap, safeConfig.teams, safeConfig.seed)
          : null;
      const previewResolvedCountry =
        previewParams.preset === 'country'
          ? (previewParams.resolvedCountryMap ??
            resolveCountryMap(previewParams.countryMap, [], previewParams.seed))
          : null;

      const canReusePreview =
        !previewGridDirty &&
        previewParams.gameMode === 'classic' &&
        previewParams.seed === safeConfig.seed &&
        previewParams.preset === safeConfig.preset &&
        previewParams.biome === safeConfig.biome &&
        previewParams.mapSize === preset.id &&
        Boolean(previewParams.ropeAnchors) === Boolean(safeConfig.ropeAnchors) &&
        seaOf(previewParams) === sea &&
        countryMapKey(previewResolvedCountry) === countryMapKey(targetResolvedCountry);

      if (canReusePreview) {
        matchGrid = previewGrid;
        matchOwnerMask = previewCountryOwnerMask;
        previewGridDirty = true;
      } else {
        matchGrid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ);
        diorama.mesher.setBiome(safeConfig.biome);
        const genRes = generateIsland(matchGrid, {
          seed: safeConfig.seed,
          preset: safeConfig.preset,
          biome: safeConfig.biome,
          waterLevel: preset.initialWaterLevel,
          countryMap: targetResolvedCountry ?? undefined,
          ropeAnchors: safeConfig.ropeAnchors,
          sea,
        });
        matchOwnerMask = genRes.countryOwnerMask;
        diorama.mesher.syncDirtyChunks(matchGrid);
        previewGrid = matchGrid;
        previewCountryOwnerMask = matchOwnerMask;
        previewParams = {
          seed: safeConfig.seed,
          preset: safeConfig.preset,
          biome: safeConfig.biome,
          mapSize: preset.id,
          gameMode: 'classic',
          fortTemplate: safeConfig.fortTemplate ?? 'twin_citadels',
          teamCount: safeConfig.teams.length,
          ropeAnchors: safeConfig.ropeAnchors,
          sea,
          ...(safeConfig.countryMap
            ? {
                countryMap: {
                  ...safeConfig.countryMap,
                  countries: [...safeConfig.countryMap.countries],
                },
              }
            : {}),
          ...(targetResolvedCountry
            ? {
                resolvedCountryMap: {
                  layout: targetResolvedCountry.layout,
                  countries: [...targetResolvedCountry.countries],
                },
              }
            : {}),
        };
        previewGridDirty = true;
      }
    }

    const localEngine = new MatchEngine(safeConfig, matchGrid, matchOwnerMask);
    if (customGrid) {
      diorama.mesher.setBiome(safeConfig.biome);
      localEngine.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(localEngine.grid);
    }
    session = new LocalMatchSession(localEngine);
    initMatchPresentation(session);
    startPracticeControls(safeConfig);
  };

  const startOnlineMatch = (init: Extract<ServerMessage, { type: 'match_init' }>): void => {
    leaveEditorVisuals();
    clearMatchSession();
    clearNetBanner();
    lobbyRoomActive = false;
    appMode = 'match';
    previewGridDirty = true;

    const remoteView = new RemoteMatchView();
    const showOthers = loadShowOthersMedia();
    const shownTeams = visibleMedia(init.config.teams, init.localTeamIndex, showOthers);
    const shownCustom = visibleCustomNations(
      init.config.teams,
      init.config.customNations,
      init.localTeamIndex,
      showOthers,
    );
    preloadTeamClips(shownTeams);
    registerCustomNations(init.config.customNations ?? {});
    setHiddenCustomFlags(
      Object.keys(init.config.customNations ?? {}).filter(
        (id) => init.config.customNations?.[id]?.flag && !shownCustom?.[id]?.flag,
      ),
    );
    remoteView.applyMatchInit({
      ...init,
      config: { ...init.config, teams: shownTeams, customNations: shownCustom },
    });
    onlineRemoteView = remoteView;
    session = new OnlineMatchSession(networkClient, remoteView);

    const inferredMapSize: MapSizeId | undefined =
      init.terrain.kind === 'procedural'
        ? (init.config.mapSize ?? init.terrain.mapSize)
        : inferBoardSize(init.config.gameMode, init.terrain.sizeX, init.config.mapSize);
    const baseWater =
      init.config.customWaterLevel ??
      (init.terrain.kind === 'procedural' ? init.terrain.waterLevel : undefined);

    ensureBoardSize(inferredMapSize, baseWater, init.config.gameMode, seaOf(init.config));
    diorama.mesher.setBiome(init.config.biome);
    remoteView.grid.markAllDirty();
    diorama.mesher.syncDirtyChunks(remoteView.grid);

    initMatchPresentation(session);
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
    returnToEditorAfterMatch = false;
    clearCustomMapMatchTemplate();
    dropEditorSession();
    const nextConfig = cloneMatchConfig(lastMatchConfig);
    delete nextConfig.customMapId;
    delete nextConfig.customMapName;
    delete nextConfig.customWaterLevel;
    delete nextConfig.customSpawns;
    delete nextConfig.customFortSlots;
    nextConfig.seed = generateRandomSeed();
    previewGridDirty = true;
    startMatch(nextConfig);
  };

  const returnToSetup = (): void => {
    returnToEditorAfterMatch = false;
    editorSession?.commitStroke();
    leaveEditorVisuals();
    sound.updateChargeHum(false, 0);
    disposeUnitVisuals();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    matchHud.hide();
    lobbyOverlay.hide();
    resetInputState();

    clearMatchSession();
    clearNetBanner();
    lobbyRoomActive = false;
    dropEditorSession();
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
    appMode = 'setup';

    setupOverlay.setRejoinRoomCode(networkClient.getLastSeat()?.roomCode ?? null);
    refreshSetupCustomMaps(selectedSetupCustomMapId);
    refreshLibraryFor('setup');
    if (selectedSetupCustomMapId !== null) {
      loadSetupCustomMapPreview(selectedSetupCustomMapId);
    } else {
      clearCustomMapMatchTemplate();
      buildPreviewIsland(setupOverlay.getPreviewParams());
    }
    hybridCamera.setSetupPreview(true);
    setHiddenCustomFlags([]);
    setupOverlay.show();
  };

  const clearJoinParamFromUrl = (): void => {
    try {
      if (typeof window.history?.replaceState !== 'function') return;
      const url = new URL(window.location.href);
      if (!url.searchParams.has('join')) return;
      url.searchParams.delete('join');
      const cleanUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // Ignore restricted history/URL environments
    }
  };

  // Authoritative Multiplayer WebSocket Client
  const alertTurn = createTurnAlert(document, () => sound.playTurnAlert());

  const networkClient = new NetworkClient({
    onSessionAssigned: (msg) => {
      silentAutoRejoinInFlight = false;
      clearJoinParamFromUrl();
      setupOverlay.setRejoinRoomCode(msg.roomCode);
      if (appMode === 'lobby') {
        lobbyOverlay.setConnectionStatus('Connected', false);
      }
    },
    onRoomState: (room) => {
      silentAutoRejoinInFlight = false;
      for (const slot of room.teamSlots) registerCustomNations(slot.customNations ?? {});
      lobbyOverlay.syncRoomState(room, networkClient.getLocalPlayerId());
      setupOverlay.setRejoinRoomCode(networkClient.getLastSeat()?.roomCode ?? null);

      if (appMode === 'match' && session?.mode === 'online') {
        if (room.status === 'LOBBY') {
          returnToOnlineLobby(room);
        } else if (matchOverShown && endOverlay.isOpen() && !endOverlay.isPauseOpen()) {
          endOverlay.showMatchOver(session.view, {
            isOnline: true,
            isHost: isLocalHost(),
            unlocked: newSkins,
          });
        }
        return;
      }

      if (appMode === 'setup' && room.status === 'LOBBY') {
        openLobbyMode(null, room);
        return;
      }

      if (appMode === 'lobby') {
        lobbyRoomActive = true;
        syncLobbyPreview(room);
      }
    },
    onMatchInit: (init) => {
      silentAutoRejoinInFlight = false;
      clearJoinParamFromUrl();
      startOnlineMatch(init);
    },
    onMatchTick: (msg) => {
      if (appMode !== 'match' || !onlineRemoteView || session?.mode !== 'online') return;
      onlineRemoteView.applyTick(msg);
      diorama.mesher.syncDirtyChunks(onlineRemoteView.grid);
      const drained = onlineRemoteView.drainEvents();
      if (drained.length > 0) {
        processSimEvents(drained);
      }
      forceTabletopIfNeeded(onlineRemoteView);
      // Only server messages reach a hidden tab: the frame loop stops there.
      alertTurn(onlineRemoteView.phase === 'ACTING' && onlineRemoteView.isLocalPlayerControllingTurn());
    },
    onNotice: (text, level) => {
      if (appMode === 'match') {
        showTransientNetBanner(text, level === 'warn');
      } else if (appMode === 'lobby') {
        lobbyOverlay.setConnectionStatus(text, level === 'warn');
      }
    },
    onError: (code, message) => {
      lobbyOverlay.dropPendingRoster();
      setupOverlay.setRejoinRoomCode(networkClient.getLastSeat()?.roomCode ?? null);

      if (silentAutoRejoinInFlight) {
        silentAutoRejoinInFlight = false;
        // A version mismatch falls through to the terminal block so the player sees the reload message
        if (code !== 'VERSION_MISMATCH') {
          networkClient.disconnect(true);
          return;
        }
      }

      // The results stay up when the room is gone; the banner says that the connection is too
      if (
        appMode === 'match' &&
        matchOverShown &&
        (code === 'INVALID_TOKEN' || code === 'ROOM_NOT_FOUND' || code === 'VERSION_MISMATCH')
      ) {
        return;
      }

      const isTerminalExitError =
        code === 'KICKED' ||
        code === 'ROOM_CLOSED' ||
        code === 'VERSION_MISMATCH' ||
        (appMode === 'match' &&
          (code === 'INVALID_TOKEN' ||
            code === 'ROOM_NOT_FOUND' ||
            code === 'SESSION_EXPIRED' ||
            code === 'WATCH_UNAVAILABLE' ||
            code === 'ROOM_FULL'));

      if (isTerminalExitError) {
        lobbyRoomActive = false;
        lobbyCustomMapPreviewId = null;
        lastLobbyPreviewKey = null;
        suppressLobbyDisconnectNotice = true;
        try {
          networkClient.disconnect(true);
        } finally {
          suppressLobbyDisconnectNotice = false;
        }
        lobbyOverlay.syncRoomState(null, null);
        if (appMode === 'match' || code === 'VERSION_MISMATCH') {
          openLobbyMode(null, null);
        }
        lobbyOverlay.setConnectionStatus(message, true, code === 'VERSION_MISMATCH');
        return;
      }

      const join = lastJoin;
      const seat = networkClient.getLastSeat();
      if (appMode === 'lobby' && code === 'MATCH_IN_PROGRESS' && join && seat?.roomCode === join.roomCode) {
        // This browser already plays in that match: a closed tab left the seat behind
        const { roomCode, playerName, reconnectToken } = seat;
        networkClient.send({ type: 'join_room', roomCode, playerName, reconnectToken });
      } else if (appMode === 'lobby' && code === 'MATCH_IN_PROGRESS' && join) {
        lobbyOverlay.offerWatch(message, () => networkClient.send({ type: 'join_room', ...join, watch: true }));
      } else if (appMode === 'lobby') {
        lobbyOverlay.setConnectionStatus(message, true);
      } else if (appMode === 'match') {
        showTransientNetBanner(message, true);
      }
    },
    onConnectionStateChange: (state: ConnectionState) => {
      if (state === 'reconnecting' || state === 'disconnected') lobbyOverlay.dropPendingRoster();
      if (appMode === 'match' && session?.mode === 'online') {
        if (state === 'reconnecting') {
          setPersistentNetBanner('Connection lost — reconnecting...', true);
        } else if (state === 'connected') {
          if (netBannerText === 'Connection lost — reconnecting...') {
            clearNetBanner();
          }
        } else if (state === 'disconnected') {
          setPersistentNetBanner('Disconnected from server', true);
        }
      } else if (appMode === 'lobby') {
        if (state === 'connecting') {
          lobbyOverlay.setConnectionStatus('Connecting...', false);
        } else if (state === 'reconnecting') {
          lobbyOverlay.setConnectionStatus('Reconnecting...', true);
        } else if (state === 'connected') {
          lobbyOverlay.setConnectionStatus('Connected', false);
        } else if (state === 'disconnected') {
          if (!suppressLobbyDisconnectNotice && lobbyRoomActive) {
            lobbyRoomActive = false;
            lobbyCustomMapPreviewId = null;
            lastLobbyPreviewKey = null;
            lobbyOverlay.syncRoomState(null, null);
            lobbyOverlay.setConnectionStatus('Disconnected from server', true);
          }
        }
      }
    },
  });

  window.addEventListener('pagehide', () => networkClient.keepSeat());

  // UI Overlays
  const setupOverlay = new SetupOverlay(appRoot, {
    teamLibrary: {
      online: () => teamLibrary.online,
      list: () => teamLibrary.list(),
      save: (t, id) => {
        const customNations = countryLibrary.customNationsFor(t.nations);
        return teamLibrary.save(Object.keys(customNations).length ? { ...t, customNations } : t, id);
      },
      remove: (id) => teamLibrary.remove(id),
    },
    landTextures: {
      get: () => landPack,
      set: (next) => {
        showLandPack(next);
        return saveLandPack(next);
      },
      readPack: (file) => packFromZip(file, (picture) => pictureToTile(picture, true)),
      readPicture: (file) => pictureToTile(file),
    },
    createCountryPreview,
    countryLibrary: {
      online: () => countryLibrary.online,
      list: () => countryLibrary.list(),
      save: (c) => countryLibrary.save(c),
      remove: (id) => countryLibrary.remove(id),
    },
    media: {
      canRecord: canRecord(),
      uploadPicture: async (f) => uploadAsset(await preparePicture(f), 'image/png'),
      uploadClip: async (b) => uploadAsset(await prepareClip(b), 'audio/wav'),
      record: async () => {
        const b = await recordClip();
        return b.size ? b : null;
      },
    },
    onPreviewTeamSound: (kind, id, clipUrl) => {
      sound.unlock();
      if (clipUrl) sound.previewClip(clipUrl);
      else if (kind === 'victory') sound.playVictorySound(id as VictorySoundId);
      else sound.playLoserSound(id as LoserSoundId);
    },
    onPreviewChange: (params) => {
      if (appMode !== 'setup') return;
      buildPreviewIsland(params);
    },
    onStartMatch: (config) => {
      returnToEditorAfterMatch = false;
      setHiddenCustomFlags([]);
      config.customNations = countryLibrary.customNationsFor(config.teams.flatMap((t) => t.nations));
      // The config is the word on it: the quick Side View button strips the map picked in Custom
      // Match, and the overlay only ever names a map that fits its mode.
      const targetCustomId = config.customMapId ?? null;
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
          if (
            customConfig.gameMode === 'forts' &&
            activeCustomFortSlots &&
            activeCustomFortSlots.length > 0
          ) {
            customConfig.customFortSlots = cloneFortSlotDefs(activeCustomFortSlots);
          } else {
            delete customConfig.customFortSlots;
          }
          startMatch(customConfig, activeCustomGridTemplate.clone());
          return;
        }
      }

      clearCustomMapMatchTemplate();
      dropEditorSession();
      startMatch(config);
    },
    onOpenEditor: () => {
      sound.unlock();
      enterEditorMode(selectedSetupCustomMapId);
    },
    onOpenMultiplayer: () => {
      sound.unlock();
      openLobbyMode();
    },
    onRejoinRoom: () => {
      sound.unlock();
      const saved = networkClient.getLastSeat();
      if (!saved) {
        setupOverlay.setRejoinRoomCode(null);
        return;
      }
      openLobbyMode();
      connectAndSend(
        saved.serverUrl,
        () => {
          networkClient.send({
            type: 'join_room',
            roomCode: saved.roomCode,
            playerName: saved.playerName,
            reconnectToken: saved.reconnectToken,
          });
        },
        { connectingText: `Rejoining room ${saved.roomCode}...` },
      );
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
    onDeleteCustomMap: async (mapId) => {
      const sessionAtStart = editorSession;
      const deleted = await mapLibrary.deleteMap(mapId);
      if (!deleted.ok) {
        setupOverlay.showCustomMapNotice(deleted.error, true);
        return;
      }
      if (
        appMode !== 'editor' &&
        editorSession !== null &&
        editorSession === sessionAtStart &&
        editorSession.mapId === mapId
      ) {
        dropEditorSession();
      }
      const wasSelected = selectedSetupCustomMapId === mapId;
      if (wasSelected) selectedSetupCustomMapId = null;
      if (appMode !== 'setup') return;
      if (wasSelected) {
        clearCustomMapMatchTemplate();
        refreshSetupCustomMaps(null);
        buildPreviewIsland(setupOverlay.getPreviewParams());
      } else {
        refreshSetupCustomMaps(selectedSetupCustomMapId);
      }
    },
    onImportCustomMapFile: async (rawJson) => {
      const imported = await mapLibrary.importMapJson(rawJson);
      if (!imported.ok) {
        setupOverlay.showCustomMapNotice(imported.error, true);
        return;
      }
      const fits = mapFitsMode(imported.meta, setupOverlay.getPreviewParams().gameMode);
      if (appMode === 'setup') {
        refreshSetupCustomMaps(fits ? imported.meta.id : selectedSetupCustomMapId);
        if (fits) loadSetupCustomMapPreview(imported.meta.id);
      }
      const where = imported.meta.view === 'side' ? 'Side View' : 'the 3D modes';
      setupOverlay.showCustomMapNotice(
        `Imported "${imported.meta.name}"!${fits ? '' : ` It is listed under ${where}.`}`,
      );
    },
  });

  /** What the player last tried to join, so a running match can be watched instead. */
  let lastJoin: { roomCode: string; playerName: string } | null = null;
  const lobbyOverlay = new LobbyOverlay(appRoot, {
    onReload: () => location.reload(),
    onCreateRoom: (playerName, serverUrl) => {
      sound.unlock();
      silentAutoRejoinInFlight = false;
      connectAndSend(
        serverUrl,
        () => {
          networkClient.send({ type: 'create_room', playerName });
        },
        { connectingText: 'Connecting to server...' },
      );
    },
    onJoinRoom: (roomCode, playerName, serverUrl) => {
      sound.unlock();
      silentAutoRejoinInFlight = false;
      lastJoin = { roomCode, playerName };
      connectAndSend(
        serverUrl,
        () => {
          networkClient.send({ type: 'join_room', roomCode, playerName });
        },
        { connectingText: `Joining room ${roomCode}...` },
      );
    },
    onLeaveRoom: () => {
      lobbyRoomActive = false;
      suppressLobbyDisconnectNotice = true;
      try {
        networkClient.send({ type: 'leave_room' });
        networkClient.disconnect(true);
        networkClient.clearSavedSession();
      } finally {
        suppressLobbyDisconnectNotice = false;
      }
      setupOverlay.setRejoinRoomCode(null);
      lobbyCustomMapPreviewId = null;
      lastLobbyPreviewKey = null;
      lobbyOverlay.syncRoomState(null, null);
      lobbyOverlay.setConnectionStatus('', false);
    },
    onUpdateConfig: (patch) => {
      networkClient.send({ type: 'update_room_config', ...patch });
    },
    onSelectCustomMap: (mapId) => {
      if (mapId === null) {
        lobbyCustomMapPreviewId = null;
        networkClient.send({ type: 'set_custom_map', mapJson: null });
        return;
      }
      const loaded = mapLibrary.loadMap(mapId);
      if (!loaded.ok) {
        lobbyOverlay.setConnectionStatus(loaded.error, true);
        return;
      }
      lobbyCustomMapPreviewId = loaded.map.id;
      const mapJson = mapLibrary.exportMapJson(loaded.map);
      // Too big for the socket too: sending it would drop the connection.
      const tooLarge = mapSizeError(mapJson);
      if (tooLarge) {
        lobbyOverlay.setConnectionStatus(tooLarge, true);
        return;
      }
      networkClient.send({ type: 'set_custom_map', mapJson });
    },
    onImportCustomMapFile: async (rawJson) => {
      const imported = await mapLibrary.importMapJson(rawJson);
      if (!imported.ok) {
        lobbyOverlay.setConnectionStatus(imported.error, true);
        return;
      }
      const maps = mapLibrary.listMaps();
      setupOverlay.setCustomMaps(maps, selectedSetupCustomMapId);
      lobbyOverlay.setCustomMaps(maps);
      if (appMode !== 'lobby' || !networkClient.isConnected()) return;
      const loaded = mapLibrary.loadMap(imported.meta.id);
      if (loaded.ok) {
        lobbyCustomMapPreviewId = loaded.map.id;
        networkClient.send({
          type: 'set_custom_map',
          mapJson: mapLibrary.exportMapJson(loaded.map),
        });
        lobbyOverlay.setConnectionStatus(`Uploaded "${imported.meta.name}"`, false);
      }
    },
    onSelectTeam: (teamIndex) => {
      networkClient.send({ type: 'select_team', teamIndex });
    },
    onUpdateTeamRoster: (patch) => networkClient.send({ type: 'update_team_roster', ...patch }),
    onLoadLibraryTeam: (teamId) => {
      networkClient.send({ type: 'load_library_team', teamId });
    },
    teamLibraryItems: () => teamLibrary.list(),
    onAddLibraryCountry: (countryId) => {
      networkClient.send({ type: 'add_library_country', countryId });
    },
    countryLibraryItems: () => countryLibrary.list(),
    onShowOthersMediaChange: (show) => {
      saveShowOthersMedia(show);
      lobbyOverlay.setShowOthersMedia(show);
    },
    onPreviewTeamSound: (kind, id, clipUrl) => {
      sound.unlock();
      if (clipUrl) sound.previewClip(clipUrl);
      else if (kind === 'victory') sound.playVictorySound(id as VictorySoundId);
      else sound.playLoserSound(id as LoserSoundId);
    },
    onSetReady: (ready) => {
      sound.unlock();
      networkClient.send({ type: 'set_ready', ready });
    },
    onKickPlayer: (playerId) => {
      networkClient.send({ type: 'kick_player', playerId });
    },
    onStartMatch: () => {
      sound.unlock();
      networkClient.send({ type: 'start_match' });
    },
    onBackToSetup: () => {
      lobbyRoomActive = false;
      suppressLobbyDisconnectNotice = true;
      try {
        if (networkClient.getRoomState() !== null) {
          networkClient.send({ type: 'leave_room' });
        }
        networkClient.disconnect(true);
      } finally {
        suppressLobbyDisconnectNotice = false;
      }
      lobbyCustomMapPreviewId = null;
      lobbyOverlay.syncRoomState(null, null);
      lobbyOverlay.hide();
      returnToSetup();
    },
  });
  lobbyOverlay.setShowOthersMedia(loadShowOthersMedia());

  const editorOverlay = new EditorOverlay(appRoot, {
    onNameChange: (name) => {
      if (!editorSession) return;
      editorSession.name = name;
      editorSession.dirty = true;
    },
    onSelectTool: (tool) => {
      if (!editorSession) return;
      commitActiveEditorStroke();
      if (needsOrbitView(tool) && editorCreativeFly) {
        setEditorCreativeMode(false);
      }
      editorSession.mirrorPicking = false;
      editorSession.tool = tool;
    },
    onNewObject: () => {
      if (!editorSession) return;
      commitActiveEditorStroke();
      editorSession.mirrorPicking = false;
      if (editorSession.capturingObject) editorSession.cancelCapture();
      else editorSession.startObjectCapture();
    },
    onPickObject: (id) => {
      const object = [...READY_MADE, ...objectLibrary.list()].find((o) => o.id === id);
      if (!editorSession || !object) return;
      commitActiveEditorStroke();
      if (editorCreativeFly) setEditorCreativeMode(false);
      editorSession.tool = 'objects';
      cancelEditorModes();
      editorSession.stampShape = object;
    },
    onRenameObject: (id, name) => {
      const res = objectLibrary.rename(id, name);
      if (!res.ok) editorOverlay.showToast(res.error, true);
      // The box already shows the name; rebuilding would swallow the click that ended the typing
      if (!res.ok || !name.trim()) editorOverlay.setObjects(objectLibrary.list());
    },
    onDeleteObject: (id) => {
      const res = objectLibrary.remove(id);
      if (!res.ok) editorOverlay.showToast(res.error, true);
      else if (editorSession?.stampShape?.id === id) editorSession.stampShape = null;
      editorOverlay.setObjects(objectLibrary.list());
    },
    onTurnObject: () => editorSession?.turnStamp(),
    onFlipObject: () => editorSession?.flipStamp(),
    onMirrorMap: () => {
      if (!editorSession) return;
      commitActiveEditorStroke();
      if (editorCreativeFly) setEditorCreativeMode(false);
      const picking = !editorSession.mirrorPicking;
      cancelEditorModes();
      editorSession.mirrorPicking = picking;
    },
    onSelectShape: (shape) => {
      if (!editorSession) return;
      editorSession.shape = shape;
    },
    onRadiusChange: (radius) => {
      if (!editorSession) return;
      const next = clamp(Math.round(radius * 2) / 2, 0.5, 10);
      editorSession.radius = next;
    },
    onSelectMaterial: (material) => {
      if (!editorSession) return;
      editorSession.material = material;
    },
    onBoxHeightChange: (height) => {
      if (!editorSession) return;
      editorSession.boxHeight = clamp(Math.round(height), 1, 40);
    },
    onBoxHollowChange: (hollow) => {
      if (!editorSession) return;
      editorSession.boxHollow = hollow;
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
    onSelectFortOwner: (ownerTeam) => {
      if (!editorSession) return;
      editorSession.fortOwnerTeam = ownerTeam;
    },
    onToggleFortMirrorX: (enabled) => {
      if (!editorSession) return;
      editorSession.fortMirrorX = enabled;
    },
    onClearFortMarkers: () => {
      if (!editorSession) return;
      if (editorSession.clearFortSlots()) {
        saveEditorDraft();
        editorOverlay.showToast('Cleared Fort markers (Ctrl+Z to undo)');
      }
    },
    onToggleXray: () => {
      editorXrayEnabled = !editorXrayEnabled;
      if (!editorXrayEnabled) {
        diorama.fogTexture.setCutaway(false);
      }
    },
    onToggleCentreLine: () => {
      editorCentreLine = !editorCentreLine;
    },
    onSquareUp: squareUpEditorView,
    onToggleCreativeFly: () => {
      setEditorCreativeMode(!editorCreativeFly);
    },
    onSelectMapSize: (nextSize) => {
      if (!editorSession || editorSession.mapSize === nextSize) return;
      const cropped = editorSession.wouldCropSolidTerrain(nextSize);
      if (!editorSession.resizeMapSize(nextSize)) return;
      const preset = refreshEditorBoard();
      editorOverlay.showToast(
        `Resized to ${preset.label}${cropped ? ' (outer terrain cropped)' : ''} (Ctrl+Z to undo)`,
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
      if (template === 'flat') {
        editorSession.applyFlatIslandTemplate();
      } else {
        editorSession.applyBlankOceanTemplate();
      }
      diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(editorSession.grid);
      if (!editorCreativeFly) recenterEditorCamera(editorHomeTarget());
      editorOverlay.showToast(
        template === 'ocean'
          ? 'Applied Blank Ocean (Ctrl+Z to undo)'
          : 'Applied Flat Island (Ctrl+Z to undo)',
      );
    },
    onLoadFortTemplate: (template, teamCount) => {
      if (!editorSession) return;
      editorSession.loadFortTemplate(template, teamCount);
      const preset = ensureEditorBoard(editorSession);
      diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(editorSession.grid);
      diorama.setBaseWaterLevel(editorSession.waterLevel);
      diorama.setWaterLevel(editorSession.waterLevel, true);
      recenterEditorCamera({
        x: preset.sizeX * 0.5,
        y: Math.max(10, editorSession.waterLevel + 4),
        z: preset.sizeZ * 0.5,
      });
      editorHoverHit = null;
      editorFlattenY = null;
      editorOverlay.showToast(`Loaded Fort Arena starter (${teamCount}T · Ctrl+Z to undo)`);
      // After the toast, so a failed autosave warning is not overwritten.
      saveEditorDraft();
    },
    onRoll: (preset, countryMap) => {
      if (!editorSession) return;
      editorSession.applyProceduralTemplate(
        preset,
        editorSession.biome,
        generateRandomSeed(),
        countryMap,
      );
      diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(editorSession.grid);
      if (!editorCreativeFly) recenterEditorCamera(editorHomeTarget());
      const summary = formatMapSummary(preset, countryMap);
      editorOverlay.showToast(`Rolled ${summary} (Ctrl+Z to undo)`);
    },
    onSelectView: (view) => {
      if (!editorSession || (view === 'side') === editorSession.grid.strip) return;
      commitActiveEditorStroke();
      cancelEditorModes();
      setEditorCreativeMode(false);
      editorSession.setView(view, generateRandomSeed());
      refreshEditorBoard();
      editorOverlay.showToast(`New ${view === 'side' ? 'Side View' : '3D'} map (Ctrl+Z to undo)`);
    },
    onRollStrip: (style) => {
      if (!editorSession) return;
      editorSession.applyStripTemplate(style, generateRandomSeed());
      refreshEditorBoard();
      editorOverlay.showToast(`Rolled ${STRIP_STYLE_LABELS[style]} (Ctrl+Z to undo)`);
    },
    onRemoveSpawn: (spawnId) => {
      if (!editorSession) return;
      editorSession.removeSpawnById(spawnId);
    },
    onUndo: () => performEditorUndo(),
    onRedo: () => performEditorRedo(),
    onSave: () => void saveEditorMap(),
    onExport: () => {
      if (!editorSession) return;
      editorSession.commitStroke();
      const mapData = editorSession.toCustomMapData(editorSession.mapId ?? generateMapId());
      const json = mapLibrary.exportMapJson(mapData);
      const tooLarge = mapSizeError(json);
      if (tooLarge) {
        editorOverlay.showToast(tooLarge, true);
        return;
      }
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
    onImportFile: async (rawJson) => {
      const imported = await mapLibrary.importMapJson(rawJson);
      if (!imported.ok) {
        editorOverlay.showToast(imported.error, true);
        return;
      }
      if (appMode !== 'editor') return;
      // Importing replaces the session: never silently discard unsaved edits
      confirmLeaveEditor(() => {
        const keepRadius = editorSession?.radius ?? 0;
        editorSession = EditorSession.fromCustomMap(imported.map, imported.grid);
        editorSession.radius = keepRadius;
        refreshSetupCustomMaps(selectedSetupCustomMapId);
        refreshEditorBoard();
        editorOverlay.showToast(`Imported "${imported.map.name}"!`);
      });
    },
    onPlayMap: () => {
      if (!editorSession) return;
      editorSession.commitStroke();
      if (!editorSession.hasPlayableDryLand(2)) {
        editorOverlay.showToast('Add dry terrain above water level before playing!', true);
        return;
      }

      setEditorCreativeMode(false);
      editorReturnView = { session: editorSession, view: hybridCamera.getOrbitView() };

      const mapName = editorSession.name.trim() || 'Untitled Island';
      activeCustomGridTemplate = editorSession.grid.clone();
      activeCustomSpawns = editorSession.spawns.map((pin) => ({ ...pin }));
      activeCustomFortSlots =
        editorSession.fortSlots.length > 0 ? cloneFortSlotDefs(editorSession.fortSlots) : null;
      activeCustomWaterLevel = editorSession.waterLevel;
      activeCustomMapId = editorSession.mapId ?? undefined;
      activeCustomMapName = mapName;
      activeCustomBiome = editorSession.biome;
      activeCustomMapSize = editorSession.mapSize;
      returnToEditorAfterMatch = true;

      const baseConfig = setupOverlay.getCurrentConfig();
      setHiddenCustomFlags([]);
      const matchConfig: MatchConfig = {
        ...baseConfig,
        gameMode: editorSession.grid.strip ? 'side' : 'classic',
        biome: editorSession.biome,
        mapSize: editorSession.mapSize,
        customWaterLevel: editorSession.waterLevel,
        customSpawns: editorSession.spawns.map((pin) => ({ ...pin })),
        customMapId: editorSession.mapId ?? undefined,
        customMapName: mapName,
        customNations: countryLibrary.customNationsFor(
          baseConfig.teams.flatMap((t) => t.nations),
        ),
      };
      delete matchConfig.customFortSlots;
      startMatch(matchConfig, editorSession.grid.clone());
    },
    onPlaytestForts: () => {
      if (!editorSession) return;
      editorSession.commitStroke();
      const validation = editorSession.getFortValidation();
      if (!validation.ready || validation.teamCount < 2) {
        editorOverlay.showToast(
          validation.issues[0] ?? 'Need at least 2 valid team Keeps before playtesting Forts!',
          true,
        );
        return;
      }

      setEditorCreativeMode(false);
      editorReturnView = { session: editorSession, view: hybridCamera.getOrbitView() };

      const mapName = editorSession.name.trim() || 'Untitled Island';
      activeCustomGridTemplate = editorSession.grid.clone();
      activeCustomSpawns = editorSession.spawns.map((pin) => ({ ...pin }));
      activeCustomFortSlots = cloneFortSlotDefs(editorSession.fortSlots);
      activeCustomWaterLevel = editorSession.waterLevel;
      activeCustomMapId = editorSession.mapId ?? undefined;
      activeCustomMapName = mapName;
      activeCustomBiome = editorSession.biome;
      activeCustomMapSize = editorSession.mapSize;
      returnToEditorAfterMatch = true;

      const baseConfig = setupOverlay.getCurrentConfig();
      const playtestTeams = buildPlaytestFortTeams(baseConfig.teams, validation.teamCount);
      setHiddenCustomFlags([]);
      const matchConfig: MatchConfig = {
        ...baseConfig,
        gameMode: 'forts',
        biome: editorSession.biome,
        mapSize: editorSession.mapSize,
        teams: playtestTeams,
        customWaterLevel: editorSession.waterLevel,
        customSpawns: editorSession.spawns.map((pin) => ({ ...pin })),
        customFortSlots: cloneFortSlotDefs(editorSession.fortSlots),
        customMapId: editorSession.mapId ?? undefined,
        customMapName: mapName,
        customNations: countryLibrary.customNationsFor(
          playtestTeams.flatMap((t) => t.nations),
        ),
      };
      startMatch(matchConfig, editorSession.grid.clone());
    },
    onBackToSetup: () => confirmLeaveEditor(returnToSetup),
  });

  const matchHud = new MatchHud(appRoot, {
    onPhrase: (index) => {
      if (session?.mode === 'online') networkClient.send({ type: 'action', kind: 'phrase', index });
    },
    onSelectWeapon: (weaponId) => {
      sound.unlock();
      if (!session || paused || endOverlay.isOpen() || !isHumanTurn()) return;
      if (session.selectWeapon(weaponId)) {
        applyPostWeaponSelect(weaponId);
      }
    },
    onToggleCamera: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!view || paused || endOverlay.isOpen()) return;
      if (isTabletopForced(view)) {
        hybridCamera.setMode('tabletop');
        return;
      }
      hybridCamera.toggleMode();
    },
    onToggleFps: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!view || paused || endOverlay.isOpen()) return;
      if (isTabletopForced(view)) {
        hybridCamera.setMode('tabletop');
        return;
      }
      hybridCamera.toggleFps();
    },
    onToggleLook: () => {
      sound.unlock();
      setFreeLook(!hybridCamera.freeLook);
    },
    onSkipTurn: skipOwnTurn,
    onOpenPause: () => {
      sound.unlock();
      openPauseMenu();
    },
    onBackToEditor: () => enterEditorMode(),
    onToggleMute: () => {
      sound.unlock();
      sound.setMuted(!sound.isMuted());
      rememberAudio();
    },
    onDetachJetpack: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!session || !view || !isHumanActing()) return;
      if (view.activeTool?.kind === 'jetpack') {
        session.detachJetpack();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      }
    },
    onDetachPogo: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!session || !view || !isHumanActing()) return;
      if (view.activeTool?.kind === 'pogo') {
        session.detachPogo();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      }
    },
    onDetachParachute: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!session || !view || !isHumanActing()) return;
      if (view.activeTool?.kind === 'parachute') {
        session.detachParachute();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      }
    },
    onFortSelectBuild: (kind) => {
      sound.unlock();
      const view = session?.view ?? null;
      if (
        !session ||
        !view ||
        !isHumanActing() ||
        !view.forts ||
        view.forts.fortActionUsedThisTurn ||
        view.activeTool !== null ||
        view.isCharging ||
        isShotgunMidBurst(view)
      ) {
        return;
      }
      enterFortPlacement({ mode: 'build', kind });
    },
    onFortSelectUpgrade: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (
        !session ||
        !view ||
        !isHumanActing() ||
        !view.forts ||
        view.forts.fortActionUsedThisTurn ||
        view.activeTool !== null ||
        view.isCharging ||
        isShotgunMidBurst(view)
      ) {
        return;
      }
      enterFortPlacement({ mode: 'upgrade' });
    },
    onFortSelectRepair: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (
        !session ||
        !view ||
        !isHumanActing() ||
        !view.forts ||
        view.forts.fortActionUsedThisTurn ||
        view.activeTool !== null ||
        view.isCharging ||
        isShotgunMidBurst(view)
      ) {
        return;
      }
      enterFortPlacement({ mode: 'repair' });
    },
    onFortCancelPlacement: () => {
      clearFortPlacement();
    },
    onFortTrayToggle: (open) => {
      if (open) {
        hybridCamera.setMode('tabletop');
      } else {
        clearFortPlacement();
      }
    },
  });

  const endOverlay = new EndOverlay(appRoot, {
    onResume: () => resumeMatch(),
    onRestartSameSeed: () => restartSameSeed(),
    onNewIsland: () => startNewRandomIsland(),
    onReturnToLobby: () => {
      if (session?.mode === 'online' && isLocalHost()) {
        networkClient.send({ type: 'rematch' });
      }
    },
    onBackToSetup: () => {
      if (session?.mode === 'online') {
        networkClient.send({ type: 'leave_room' });
        networkClient.disconnect(true);
        networkClient.clearSavedSession();
        lobbyCustomMapPreviewId = null;
        lobbyOverlay.syncRoomState(null, null);
        lobbyOverlay.hide();
        setupOverlay.setRejoinRoomCode(null);
      } else if (returnToEditorAfterMatch && editorSession !== null) {
        returnToEditorAfterMatch = false;
        enterEditorMode();
        return;
      }
      returnToSetup();
    },
    onEditMap: () => {
      returnToEditorAfterMatch = false;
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
          fortSlots: activeCustomFortSlots ? cloneFortSlotDefs(activeCustomFortSlots) : undefined,
          grid: activeCustomGridTemplate.clone(),
        });
        enterEditorMode();
      }
    },
    onVolumeChange: (v) => {
      sound.unlock();
      sound.setVolume(v);
      rememberAudio();
    },
    onMuteToggle: () => {
      sound.unlock();
      sound.setMuted(!sound.isMuted());
      rememberAudio();
    },
    onShotGhostToggle: () => {
      shotGhostOn = !shotGhostOn;
      saveShotGhost(shotGhostOn);
    },
  });

  // Boot into live 3D Setup Preview immediately
  refreshSetupCustomMaps(null);
  refreshLibraryFor('setup');
  buildPreviewIsland(setupOverlay.getPreviewParams());
  hybridCamera.setSetupPreview(true);
  setupOverlay.show();

  const savedSession = networkClient.getSavedSession();
  setupOverlay.setRejoinRoomCode(networkClient.getLastSeat()?.roomCode ?? null);

  const joinParamRaw = new URLSearchParams(window.location.search).get('join');
  const parsedJoinCode = joinParamRaw ? joinParamRaw.trim().toUpperCase() : null;
  const joinParamCode =
    parsedJoinCode && isValidRoomCode(parsedJoinCode) ? parsedJoinCode : null;

  if (savedSession !== null && (!joinParamCode || savedSession.roomCode === joinParamCode)) {
    silentAutoRejoinInFlight = true;
    connectAndSend(
      savedSession.serverUrl,
      () => {
        networkClient.send({
          type: 'join_room',
          roomCode: savedSession.roomCode,
          playerName: savedSession.playerName,
          reconnectToken: savedSession.reconnectToken,
        });
      },
      { silent: true },
    );
  } else if (joinParamCode) {
    openLobbyMode(joinParamCode);
  }

  // Input listeners (Pointer Lock: the Level Editor's Creative Fly mode, and free look in matches)
  document.addEventListener('pointerlockchange', () => {
    if (isPointerLocked()) {
      pointerLockedAtMs = performance.now();
      // The lock arrives late: free look may have been switched off again meanwhile
      if (appMode !== 'editor' && !hybridCamera.freeLook) exitPointerLockSafe();
    } else {
      setFreeLook(false); // Esc, or the window lost focus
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
        if (!isPointerLocked()) {
          if (e.button === 0) requestPointerLockSafe();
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
          if (!hit || !flyClickTool(editorSession.tool, e.button)) return;

          if (editorSession.tool === 'box') {
            editorSession.startBox(hit); // follows the crosshair until the button is let go
            return;
          }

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

      if (e.button === 0 && !e.shiftKey && !editorSession.mirrorPicking) {
        const hit = raycastEditorCursor(e.clientX, e.clientY);
        editorHoverHit = hit;
        const drawnPin =
          editorSession.tool === 'spawn' ? drawnEditorPin(e.clientX, e.clientY, hit) : null;
        if (drawnPin) {
          editorSession.removeSpawnById(drawnPin.id);
        } else if (hit) {
          if (editorSession.tool === 'spawn') {
            const res = editorSession.placeOrToggleSpawn(hit.point, hit.normal);
            if (res.action === 'rejected' && res.reason) {
              editorOverlay.showToast(res.reason, true);
            }
          } else if (editorSession.tool === 'box' || editorSession.capturingObject) {
            editorSession.startBox(hit);
          } else if (isStampTool(editorSession.tool) || isFortEditorTool(editorSession.tool)) {
            // Handled on short left-click in pointerup so drags/pans never misfire Fort markers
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
              editorSession.lockStrokePlane(hit);
            }
            applyEditorDabAtHit(editorSession, hit, true);
            diorama.mesher.syncDirtyChunks(editorSession.grid);
          }
        }
      }
      return;
    }

    const view = session?.view ?? null;
    if (!session || !view || paused || endOverlay.isOpen()) return;

    // Right-click while charging cancels charge safely
    if (e.button === 2 && view.isCharging && isHumanControlling()) {
      cancelActiveCharge();
    }
    if (hybridCamera.freeLook) return; // no pointer to click with

    // a second finger (a pinch) is not a tap, and neither is the drag it joins
    if (e.pointerType === 'touch' && dragState.active) {
      dragState.totalDist = Infinity;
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
    const placementMode = getPlacementMode();
    if (fortPlacement !== null && isHumanActing()) {
      placementHoverHit = raycastPlacementSurface(e.clientX, e.clientY, false);
    } else if (placementMode) {
      placementHoverHit = raycastPlacementSurface(
        e.clientX,
        e.clientY,
        placementMode === 'homing',
      );
    }
  });

  window.addEventListener('pointermove', (e) => {
    lastPointerClient = { x: e.clientX, y: e.clientY };
    pointingPaused = false;
    if (appMode !== 'editor') pointerOverCanvas = e.target === diorama.canvas;

    if (appMode === 'editor' && editorSession) {
      if (editorCreativeFly) {
        if (isPointerLocked()) {
          const { dx, dy } = lookDelta(e);
          hybridCamera.lookEditorFly(dx, dy);
          if (editorSession.boxDragging && e.buttons & 2) cancelEditorModes(); // as in the orbit view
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
      const from = { x: dragState.lastX, y: dragState.lastY };
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;
      dragState.totalDist += Math.hypot(dx, dy);

      if (editorSession.boxDragging) {
        // A second button pressed mid-drag arrives here, not as a pointerdown: right cancels
        if (e.buttons & 2) {
          cancelEditorModes();
        } else {
          const ray = pointerRay(e.clientX, e.clientY);
          if (ray) editorSession.dragBox(ray.origin, ray.dir);
        }
        return;
      }

      if (editorSculpting) {
        if (!isHillTool(editorSession.tool)) {
          // Pointer events skip pixels on a fast drag: brush the points in between too
          for (const p of strokeSamples(from, { x: e.clientX, y: e.clientY })) {
            const hit = raycastEditorCursor(p.x, p.y);
            if (hit) applyEditorDabAtHit(editorSession, hit, false);
          }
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

    const view = session?.view ?? null;
    if (!session || !view || paused || endOverlay.isOpen()) return;

    if (hybridCamera.freeLook) {
      const { dx, dy } = lookDelta(e);
      hybridCamera.look(dx, dy);
      return;
    }

    const placementMode = getPlacementMode();
    if (fortPlacement !== null && isHumanActing()) {
      placementHoverHit = raycastPlacementSurface(e.clientX, e.clientY, false);
    } else if (placementMode) {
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

    const sideAimDrag =
      hybridCamera.mode === 'side' &&
      placementMode === null &&
      !isAwaitingPick() &&
      fortPlacement === null &&
      !dragState.shift &&
      !e.shiftKey &&
      dragState.button === 2;
    if (hybridCamera.mode === 'behind' || hybridCamera.mode === 'fps' || sideAimDrag) {
      // Behind-the-Ball & FPS Aim: Left-drag or Right-drag directly steers aim yaw & pitch (no Pointer Lock)
      if ((dragState.button === 0 || dragState.button === 2) && isHumanControlling()) {
        const yawSens =
          hybridCamera.mode === 'fps' ? FPS_DRAG_YAW_SENSITIVITY : BEHIND_DRAG_YAW_SENSITIVITY;
        const pitchSens =
          hybridCamera.mode === 'fps' ? FPS_DRAG_PITCH_SENSITIVITY : BEHIND_DRAG_PITCH_SENSITIVITY;
        const deltaYaw = sideAimDrag ? 0 : -dx * yawSens * hybridCamera.aimScale; // Side View: only vertical motion aims
        const deltaPitch = -dy * pitchSens * hybridCamera.aimScale;
        if (
          session.mode === 'online' &&
          view.isLocalPlayerControllingTurn() &&
          gunLock.targetId === null && // a locked sight weighs the drag in buildHumanInput
          view.activeTool?.kind !== 'smg' &&
          view.activeTool?.kind !== 'drill'
        ) {
          const active = view.getActiveUnit();
          if (active && active.alive) {
            session.setLocalAim?.(active.aimYaw + deltaYaw, active.aimPitch + deltaPitch);
          }
        } else {
          pendingAimDeltaYaw += deltaYaw;
          pendingAimDeltaPitch += deltaPitch;
        }
      }
      return;
    }

    // Tabletop and Side View. While a spot is being picked a drag this short is still a click
    const picking = fortPlacement !== null || isAwaitingPick();
    const clickPx = e.pointerType === 'touch' ? PLACEMENT_TAP_DRAG_PX : PLACEMENT_CLICK_DRAG_PX;
    if (picking && dragState.button === 0 && dragState.totalDist <= clickPx) return;
    const shift = dragState.shift || e.shiftKey;
    if (dragAction(hybridCamera.mode, dragState.button, shift, picking) === 'orbit') {
      hybridCamera.orbit(dx, dy);
    } else {
      hybridCamera.pan(dx, dy);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (appMode === 'editor' && editorSession) {
      if (editorCreativeFly) {
        if (e.button === 0 && editorSession.finishBox() > 0) {
          diorama.mesher.syncDirtyChunks(editorSession.grid);
        }
        if (creativeHoldButton === null || e.button === creativeHoldButton) {
          commitActiveEditorStroke();
        }
        return;
      }
      const wasSculpting = editorSculpting;
      const wasShortLeftClick =
        !wasSculpting &&
        dragState.active &&
        (dragState.pointerId === -1 || e.pointerId === dragState.pointerId) &&
        dragState.button === 0 &&
        !dragState.shift &&
        !e.shiftKey &&
        dragState.totalDist <= PLACEMENT_CLICK_DRAG_PX;
      // A short right click (a right drag orbits) drops a capture or a mirror pick
      if (e.button === 2 && dragState.button === 2 && dragState.totalDist <= PLACEMENT_CLICK_DRAG_PX) {
        cancelEditorModes();
      }
      const endsCapture = e.button === 0 && editorSession.capturingObject;
      if (endsCapture) {
        const captured = editorSession.finishCapture();
        // The Move tool keeps what it lifted in hand; New object saves it
        const added = captured?.ok && editorSession.tool !== 'move' ? objectLibrary.add(captured.shape) : captured;
        if (added && !added.ok) {
          editorOverlay.showToast(added.error, true);
        } else if (added && 'object' in added) {
          editorOverlay.setObjects(objectLibrary.list());
          editorSession.stampShape = added.object;
          editorOverlay.showToast(`Saved ${added.object.name}`);
        }
      }
      if (e.button === 0 && editorSession.boxDragging && editorSession.finishBox() > 0) {
        diorama.mesher.syncDirtyChunks(editorSession.grid);
      }
      commitActiveEditorStroke();
      if (dragState.active && (dragState.pointerId === -1 || e.pointerId === dragState.pointerId)) {
        dragState.active = false;
        dragState.pointerId = -1;
        dragState.button = -1;
      }
      if (wasShortLeftClick && editorSession.mirrorPicking) {
        const keep = mirrorHalfAt(raycastEditorCursor(e.clientX, e.clientY)?.point);
        const res = keep ? editorSession.mirrorMap(keep) : null;
        if (res && !res.ok) {
          editorOverlay.showToast(res.reason, true);
        } else if (res) {
          diorama.mesher.syncDirtyChunks(editorSession.grid);
          editorOverlay.showToast('Mirrored the map (Ctrl+Z to undo)');
          saveEditorDraft();
        }
      } else if (wasShortLeftClick && !endsCapture && isStampTool(editorSession.tool)) {
        const hit = raycastEditorCursor(e.clientX, e.clientY) ?? editorHoverHit;
        if (hit && editorSession.stampObject(hit) > 0) {
          diorama.mesher.syncDirtyChunks(editorSession.grid);
          saveEditorDraft();
        }
      } else if (wasShortLeftClick && isFortEditorTool(editorSession.tool)) {
        const hit = raycastEditorCursor(e.clientX, e.clientY) ?? editorHoverHit;
        if (hit) {
          const res =
            editorSession.tool === 'fort_keep'
              ? editorSession.toggleFortKeep(hit.point)
              : editorSession.tool === 'fort_slot'
                ? editorSession.toggleFortSlot(hit.point)
                : editorSession.clickFortBridge(hit.point);
          if (res.action === 'rejected' && res.reason) {
            editorOverlay.showToast(res.reason, true);
          } else if (
            res.action === 'placed' ||
            res.action === 'removed' ||
            res.action === 'linked' ||
            res.action === 'unlinked'
          ) {
            saveEditorDraft();
          }
          editorOverlay.sync(
            editorSession,
            editorXrayEnabled,
            hit.point,
            editorCreativeFly,
            false,
            false,
          );
        }
      }
      return;
    }

    if (!dragState.active || (dragState.pointerId !== -1 && e.pointerId !== dragState.pointerId)) {
      return;
    }

    const wasShortLeftClick =
      dragState.button === 0 &&
      !dragState.shift &&
      dragState.totalDist <= (e.pointerType === 'touch' ? PLACEMENT_TAP_DRAG_PX : PLACEMENT_CLICK_DRAG_PX);
    // a lifted finger is nowhere: left set, a tap near the edge would scroll the view for ever
    if (e.pointerType === 'touch') pointerOverCanvas = false;

    dragState.active = false;
    dragState.pointerId = -1;
    dragState.button = -1;

    const view = session?.view ?? null;
    if (
      wasShortLeftClick &&
      fortPlacement !== null &&
      isHumanActing() &&
      session &&
      view &&
      view.forts &&
      !view.forts.fortActionUsedThisTurn &&
      !isShotgunMidBurst(view)
    ) {
      const hit = raycastPlacementSurface(e.clientX, e.clientY, false) ?? placementHoverHit;
      const teamIndex = view.getLocalTeamIndex() ?? view.activeTeamIndex;
      const pick = pickFortTarget(hit?.point ?? null, fortPlacement, view.forts, teamIndex);
      let ok = false;
      if (fortPlacement.mode === 'build' && pick?.kind === 'slot') {
        if (!isFortBuildTargetValid(view, pick.slot, fortPlacement.kind, teamIndex)) {
          return;
        }
        ok = session.fortBuild(pick.slot.id, fortPlacement.kind);
      } else if (fortPlacement.mode === 'upgrade' && pick?.kind === 'building') {
        ok = session.fortUpgrade(pick.building.id);
      } else if (fortPlacement.mode === 'repair' && pick?.kind === 'building') {
        ok = session.fortRepair(pick.building.id);
      }
      if (ok) {
        if (session.mode === 'local') {
          diorama.mesher.syncDirtyChunks(session.view.grid);
        }
        placementHoverHit = null;
        clearFortPlacement();
        matchHud.closeFortBuildTray();
        const drained = session.drainEvents?.() ?? [];
        if (drained.length > 0) {
          processSimEvents(drained);
        }
      }
      return;
    }

    const placementMode = getPlacementMode();
    if (wasShortLeftClick && placementMode && session && view) {
      const hit =
        raycastPlacementSurface(e.clientX, e.clientY, placementMode === 'homing') ??
        placementHoverHit;
      if (hit) {
        if (placementMode === 'airstrike' || placementMode === 'napalm_strike') {
          const isNapalm = placementMode === 'napalm_strike';
          const fired = isNapalm
            ? session.fireNapalmStrike(hit.point, sweepYawFor(view.grid))
            : session.fireAirstrike(hit.point, sweepYawFor(view.grid));
          if (fired) {
            placementHoverHit = null;
            effects.setAirstrikePreview(
              false,
              null,
              sweepYawFor(view.grid),
              view.grid,
              view.waterLevel,
              isNapalm,
            );
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              processSimEvents(drained);
            }
          }
        } else if (placementMode === 'super_strike') {
          const fired = session.fireSuperStrike(hit.point);
          if (fired) {
            placementHoverHit = null;
            effects.setSuperStrikePreview(false, null, null);
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              processSimEvents(drained);
            }
          }
        } else if (placementMode === 'homing') {
          session.setHomingTarget(hit.point);
        } else if (placementMode === 'teleport') {
          const teleported = session.executeTeleport(hit.point, hit.normal);
          if (teleported) {
            placementHoverHit = null;
            effects.setTeleportPreview(false, null, false);
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              processSimEvents(drained);
            }
          }
        } else if (placementMode === 'girder') {
          const placed = session.placeSteelBridge(hit.point, bridgeYaw, getCurrentBridgeShape());
          if (placed) {
            diorama.mesher.syncDirtyChunks(session.view.grid);
            placementHoverHit = null;
            effects.setBridgePreview(false, [], false);
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              processSimEvents(drained);
            }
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
        appMode === 'match' && session !== null && !paused && !endOverlay.isOpen();
      const canZoomEditor = appMode === 'editor' && editorSession !== null;
      if (!canZoomMatch && !canZoomEditor) return;
      e.preventDefault();

      const lineMult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      // Shift turns a wheel sideways on some systems. A trackpad pinch (ctrlKey) always zooms.
      const rawDelta = (canZoomEditor && e.shiftKey && e.deltaY === 0 ? e.deltaX : e.deltaY) * lineMult;
      if (
        appMode === 'editor' &&
        editorSession &&
        !e.ctrlKey &&
        (editorCreativeFly || e.shiftKey) &&
        (toolHasSize(editorSession.tool) || setsBoxHeight(editorSession))
      ) {
        const step = wheelStep(rawDelta);
        if (step !== 0) stepEditorSize(step);
        return;
      }
      if (appMode === 'editor' && editorSession && editorCreativeFly) {
        if (rawDelta !== 0) {
          hybridCamera.moveEditorFly(
            -Math.sign(rawDelta),
            0,
            0,
            false,
            Math.min(0.1, Math.abs(rawDelta) * 0.001),
          );
        }
        return;
      }
      // Trackpad pinch emits ctrlKey=true with finer deltas; mouse wheel & 2-finger scroll use standard scale
      const zoomScale = e.ctrlKey ? 0.28 : 0.06;
      const wheel = clamp(rawDelta * zoomScale, -16, 16);
      if (appMode === 'editor' && editorSession) {
        if (editorSession.grid.strip) {
          hybridCamera.zoom(wheel);
        } else {
          const hit = raycastEditorCursor(e.clientX, e.clientY);
          hybridCamera.zoomToward(Math.exp(wheel * 0.02), hit?.point ?? null);
        }
      } else {
        zoomLeft += wheel;
      }
    },
    { passive: false },
  );

  window.addEventListener('keydown', (e) => {
    sound.unlock();

    // Never hijack or preventDefault keys while typing in <input>/<select>/<textarea>
    if (isEditableElementFocused(e.target)) {
      if (e.code === 'Escape' && !e.repeat) {
        if (session && endOverlay.isPauseOpen()) {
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
          void saveEditorMap();
          return;
        }
        return;
      }

      if (e.code === 'Space' || e.code === 'Backspace' || e.code === 'Delete') {
        e.preventDefault();
      }

      heldKeys.add(e.code);

      if (editorCreativeFly && !e.repeat && e.code === 'KeyW') {
        const now = performance.now();
        if (now - lastWTapMs <= DOUBLE_TAP_W_MS) {
          wSprintActive = true;
        }
        lastWTapMs = now;
        return;
      }

      if (e.code === 'Escape' && !e.repeat) {
        cancelEditorModes();
        if (editorSession.fortBridgeSourceId !== null) {
          editorSession.fortBridgeSourceId = null;
          editorOverlay.sync(
            editorSession,
            editorXrayEnabled,
            editorHoverHit?.point ?? null,
            editorCreativeFly,
            isPointerLocked(),
            editorFastFly,
          );
        }
        return;
      }

      const action = editorKeyAction(e.code);
      if (!action || (e.repeat && action.kind !== 'radius')) {
        return;
      }
      switch (action.kind) {
        case 'tool':
          commitActiveEditorStroke();
          if (needsOrbitView(action.tool) && editorCreativeFly) {
            setEditorCreativeMode(false);
          }
          editorSession.mirrorPicking = false;
          editorSession.tool = action.tool === 'raise' ? nextHillTool(editorSession.tool) : action.tool;
          break;
        case 'material':
          stepEditorMaterial(action.step);
          break;
        case 'radius':
          stepEditorSize(action.step);
          break;
        case 'pick':
          pickEditorBlockUnderCrosshair();
          break;
        case 'xray':
          if (editorSession.grid.strip) break;
          editorXrayEnabled = !editorXrayEnabled;
          if (!editorXrayEnabled) {
            diorama.fogTexture.setCutaway(false);
          }
          break;
        case 'centreLine':
          editorCentreLine = !editorCentreLine;
          break;
        case 'squareUp':
          squareUpEditorView();
          break;
        case 'turnObject':
          if (isStampTool(editorSession.tool)) editorSession.turnStamp();
          break;
        case 'flipObject':
          if (isStampTool(editorSession.tool)) editorSession.flipStamp();
          break;
        case 'mirrorX':
          if (isFortEditorTool(editorSession.tool)) {
            editorSession.fortMirrorX = !editorSession.fortMirrorX;
          }
          break;
        case 'deletePin': {
          const hovered =
            (pointerOverCanvas && lastPointerClient
              ? drawnEditorPin(lastPointerClient.x, lastPointerClient.y, editorHoverHit)
              : null) ??
            (editorHoverHit
              ? editorSession.findNearestSpawn(editorHoverHit.point, SPAWN_HOVER_RADIUS)
              : null);
          if (hovered) {
            editorSession.removeSpawnById(hovered.id);
          }
          break;
        }
        case 'home':
          recenterEditorCamera(editorHomeTarget());
          break;
        case 'toggleFly':
          setEditorCreativeMode(!editorCreativeFly);
          break;
        case 'fastFly':
          if (editorCreativeFly) {
            editorFastFly = !editorFastFly;
          }
          break;
      }
      return;
    }

    const view = session?.view ?? null;
    if (!session || !view) {
      return;
    }

    if (GAME_PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault();
    }

    // Handle Escape: cancel Fort placement -> close Fort Build Tray -> close Arsenal drawer -> cancel active charge -> toggle pause menu (NEVER detaches Jetpack)
    if (e.code === 'Escape' && !e.repeat) {
      if (hybridCamera.freeLook) {
        setFreeLook(false);
      } else if (fortPlacement !== null) {
        clearFortPlacement();
      } else if (matchHud.closePhrases()) {
        // the list is shut: nothing else
      } else if (matchHud.isFortBuildTrayOpen()) {
        matchHud.closeFortBuildTray();
      } else if (matchHud.isArsenalDrawerOpen()) {
        matchHud.closeArsenalDrawer();
      } else if (view.isCharging && isHumanControlling()) {
        cancelActiveCharge();
      } else if (endOverlay.isPauseOpen()) {
        resumeMatch();
      } else if (!endOverlay.isOpen() && view.phase !== 'MATCH_OVER') {
        openPauseMenu();
      }
      return;
    }

    if (e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && inTestMatch()) {
      enterEditorMode();
      return;
    }

    if (paused || endOverlay.isOpen() || view.phase === 'MATCH_OVER') {
      return;
    }

    if (spentKeys.has(e.code)) {
      return;
    }
    heldKeys.add(e.code);

    if (e.repeat) {
      return;
    }

    // Camera controls
    if (e.code === 'KeyZ') {
      setFreeLook(!hybridCamera.freeLook);
      return;
    }
    if (e.code === 'KeyC') {
      if (isTabletopForced(view)) {
        hybridCamera.setMode('tabletop');
      } else {
        hybridCamera.toggleMode();
      }
      return;
    }
    if (e.code === 'KeyV') {
      if (isTabletopForced(view)) {
        hybridCamera.setMode('tabletop');
      } else {
        hybridCamera.toggleFps();
      }
      return;
    }
    if (e.code === 'KeyH') {
      const active = view.getActiveUnit();
      const viewerTeam = view.getViewerTeamIndex();
      if (active && view.fog.isUnitVisibleToTeam(viewerTeam, active)) {
        hybridCamera.recenter(active.pos);
      } else if (viewerTeam !== null) {
        const ownUnit = view.units.find((u) => u.alive && u.teamIndex === viewerTeam);
        if (ownUnit) {
          hybridCamera.recenter(ownUnit.pos);
        }
      }
      return;
    }

    // Saying something (online) works on anyone's turn
    if (e.code === 'KeyP') {
      if (!e.repeat) matchHud.togglePhrases();
      return;
    }
    if (e.code.startsWith('Digit') && matchHud.pickPhrase(Number(e.code.slice(5)))) return;

    // Human turn discrete commands
    if (!isHumanTurn()) {
      return;
    }

    if (e.code === 'KeyB') {
      if (
        isHumanActing() &&
        view.forts !== null &&
        !view.forts.fortActionUsedThisTurn &&
        !view.isCharging &&
        view.activeTool === null &&
        !isShotgunMidBurst(view)
      ) {
        const opened = matchHud.toggleFortBuildTray();
        if (opened) {
          hybridCamera.setMode('tabletop');
        } else {
          clearFortPlacement();
        }
      }
      return;
    }
    if (e.code === 'KeyT') {
      if (!e.repeat && isHumanActing()) session.cycleUnit();
      return;
    }
    if (e.code === 'Tab') {
      clearFortPlacement();
      matchHud.closeFortBuildTray();
      matchHud.toggleArsenalDrawer();
      return;
    }
    if (e.code === 'KeyX' && isHumanActing()) {
      if (view.activeTool?.kind === 'jetpack') {
        session.detachJetpack();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      } else if (view.activeTool?.kind === 'pogo') {
        session.detachPogo();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      } else if (view.activeTool?.kind === 'parachute') {
        session.detachParachute();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      }
      return;
    }
    if (e.code.startsWith('Digit')) {
      const num = Number(e.code.slice(5));
      if (num >= 1 && num <= QUICK_BAR_WEAPONS.length) {
        const weaponId = QUICK_BAR_WEAPONS[num - 1];
        if (session.selectWeapon(weaponId)) {
          applyPostWeaponSelect(weaponId);
        }
      }
      return;
    }
    if (e.code === 'KeyG') {
      if (getPlacementMode() === 'girder') {
        bridgeShapeIdx = (bridgeShapeIdx + 1) % BRIDGE_SHAPE_ORDER.length;
      } else {
        session.cycleFuse();
      }
      return;
    }
    if (e.code === 'KeyR') {
      const mode = getPlacementMode();
      const onStrip = view.grid.strip;
      if (mode === 'airstrike' || mode === 'napalm_strike') {
        // Side View: the run is along x, so R flips its direction
        airstrikeSweepYaw = onStrip
          ? -snapYawToPlane(airstrikeSweepYaw)
          : airstrikeSweepYaw + AIRSTRIKE_ROTATE_STEP;
        return;
      }
      if (mode === 'girder') {
        // Side View: the span lies along +x (0) or -x (pi)
        bridgeYaw = onStrip ? (Math.cos(bridgeYaw) >= 0 ? Math.PI : 0) : bridgeYaw + AIRSTRIKE_ROTATE_STEP;
        return;
      }
    }
    if (e.code === 'Backspace') {
      // one stray press must not end a turn: the banner asks, a second press does it.
      // After the attack there is only the retreat left to give up, so one press will do.
      if (e.repeat || (view.phase !== 'ACTING' && view.phase !== 'TURN_INTRO' && view.phase !== 'RETREAT')) return;
      if (view.phase === 'RETREAT' || skipAsked(`${view.turnCount}:${view.activeUnitId}`, performance.now())) session.skipTurn();
      else matchHud.showSiegeToast('Press again to skip your turn', 'danger');
      return;
    }
    if (
      e.code === 'Space' &&
      isHumanControlling() &&
      !matchHud.isArsenalDrawerOpen() &&
      !matchHud.isFortBuildTrayOpen() &&
      fortPlacement === null
    ) {
      if (isSwimming(view)) {
        jumpTaps.reset(); // held to swim up: see buildHumanInput
      } else if (isHanging(view)) {
        // This press lets go: it never counts towards a backflip
        pendingJump = true;
        jumpTaps.reset();
      } else if (e.shiftKey || heldKeys.has('ShiftLeft') || heldKeys.has('ShiftRight')) {
        // Shift is "crouch": a long jump while walking, a backflip while standing
        pendingJump = true;
        pendingLongJump = true;
        jumpTaps.reset();
      } else {
        const unit = view.getActiveUnit();
        const canHop =
          Boolean(unit?.grounded) &&
          unit?.moveState !== 'knocked' &&
          view.activeTool === null &&
          !view.isCharging &&
          !isAwaitingPick();
        if (jumpTaps.press(performance.now(), canHop) === 'backflip') pendingBackflip = true;
        else pendingJump = true;
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    heldKeys.delete(e.code);
    spentKeys.delete(e.code);
    if (e.code === 'KeyW') {
      wSprintActive = false;
    }
    if (e.code === 'KeyF') {
      fireReleaseSuppressed = false;
    }
  });

  window.addEventListener('blur', () => {
    if (editorSession) {
      commitActiveEditorStroke();
    }
    wSprintActive = false;
    pointerOverCanvas = false; // no edge scrolling while the window is unfocused
    if (session?.view.isCharging && isHumanControlling()) {
      session.cancelCharge();
    }
    resetInputState();
    sound.updateChargeHum(false, 0);
  });

  // When our burn or rope ends, the keys that were working it go inert until pressed again
  const noteToolEnd = (view: ActiveMatchSession['view']): void => {
    const tool = view.isLocalPlayerControllingTurn() ? (view.activeTool?.kind ?? null) : null;
    if (prevOwnTool === 'blowtorch' && tool !== 'blowtorch') spendDirectionKeys(heldKeys, spentKeys);
    if (prevOwnTool === 'rope' && tool !== 'rope') {
      spendDirectionKeys(heldKeys, spentKeys, releaseSpentKeys(Boolean(view.grid.strip)));
    }
    prevOwnTool = tool;
  };

  /** No player input this step. */
  const dropInput = (view: ActiveMatchSession['view']): void => {
    pendingJump = false;
    pendingBackflip = false;
    pendingLongJump = false;
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;
    aimYawRamp.step(0, 0);
    aimPitchRamp.step(0, 0);
    // One press, one shotgun shell: F held while the first resolves must not fire the second
    if (view.phase === 'RESOLVING' && view.isLocalPlayerControllingTurn() && heldKeys.has('KeyF')) {
      fireReleaseSuppressed = true;
    }
  };

  // Build PlayerInput for a locally human-controlled turn
  const buildHumanInput = (activeSession: ActiveMatchSession, stepDt: number): PlayerInput => {
    const view = activeSession.view;
    noteToolEnd(view);
    if (matchHud.isArsenalDrawerOpen() || matchHud.isFortBuildTrayOpen()) {
      dropInput(view);
      return IDLE_INPUT;
    }

    if (view.activeTool?.kind === 'critter_control') {
      const aim = aimKeys(heldKeys, arrowsAim());
      const steerYawInput = clamp(
        (heldKeys.has('KeyA') ? 1 : 0) - (heldKeys.has('KeyD') ? 1 : 0) + aim.yaw, -1, 1);
      const steerPitchInput = clamp(
        (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0) + aim.pitch, -1, 1);
      const aimDeltaYaw = steerYawInput * HUSSAR_YAW_RATE * stepDt + pendingAimDeltaYaw;
      const aimDeltaPitch = steerPitchInput * HUSSAR_PITCH_RATE * stepDt + pendingAimDeltaPitch;
      pendingAimDeltaYaw = 0;
      pendingAimDeltaPitch = 0;
      pendingJump = false;
      pendingBackflip = false;
      pendingLongJump = false;
      const fireHeld = heldKeys.has('KeyF') && !fireReleaseSuppressed;
      return { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw, aimDeltaPitch, fireHeld };
    }

    const active = view.getActiveUnit();
    // Behind/FPS: movement is relative to the ball's aim, so it must strafe rather than turn
    const aimRelative = (hybridCamera.mode === 'behind' || hybridCamera.mode === 'fps') && active;
    const refYaw = aimRelative ? active.aimYaw : hybridCamera.getCameraYaw();
    const sideView = view.grid.strip;
    const hanging = isHanging(view);
    const sideKeys = mapSideViewKeys(heldKeys, hanging);

    const forwardInput = (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0);
    const rightInput = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);

    // forward = (sin(yaw), 0, cos(yaw)), right = forward × up = (-cos(yaw), 0, sin(yaw))
    const sinY = Math.sin(refYaw);
    const cosY = Math.cos(refYaw);
    let moveX = sinY * forwardInput - cosY * rightInput;
    let moveZ = cosY * forwardInput + sinY * rightInput;
    if (sideView) {
      // Side View: A/D walk along x, W/S tilt the aim; no z movement
      moveX = sideKeys.moveX;
      moveZ = 0;
    }
    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 1) {
      moveX /= moveLen;
      moveZ /= moveLen;
    }

    const awaitingPick = isAwaitingPick();
    if (awaitingPick) {
      // Picking a target: WASD and arrows pan the camera (and the pointer at a screen edge), not the ball
      const has = (...c: string[]): number => (c.some((k) => heldKeys.has(k)) ? 1 : 0);
      let panFwd = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown');
      let panRight = has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft');
      if (pointerOverCanvas && lastPointerClient && !dragState.active) {
        const r = diorama.canvas.getBoundingClientRect();
        const edge = edgePanInput(
          lastPointerClient.x - r.left,
          lastPointerClient.y - r.top,
          r.width,
          r.height,
        );
        panFwd = clamp(panFwd + edge.forward, -1, 1);
        panRight = clamp(panRight + edge.right, -1, 1);
      }
      hybridCamera.panByInput(panFwd, panRight, stepDt);
      moveX = 0;
      moveZ = 0;
      pendingAimDeltaYaw = 0;
      pendingAimDeltaPitch = 0;
    }

    const aim = aimKeys(heldKeys, arrowsAim(), hanging, turnAims());
    const keyYawDelta =
      aimYawRamp.step(sideView || awaitingPick ? 0 : aim.yaw, stepDt) * KEY_AIM_YAW_SPEED * hybridCamera.aimScale * stepDt;
    const keyPitchDelta =
      aimPitchRamp.step(awaitingPick ? 0 : sideView ? sideKeys.aimPitchDir : aim.pitch, stepDt) *
      KEY_AIM_PITCH_SPEED *
      hybridCamera.aimScale *
      stepDt;

    let aimDeltaYaw = sideView ? 0 : keyYawDelta + pendingAimDeltaYaw;
    let aimDeltaPitch = keyPitchDelta + pendingAimDeltaPitch;
    // 3D blowtorch: A/D and J/L turn it left/right of its own heading. Camera-relative
    // movement would stop at the pressed screen direction and never turn right round.
    if (view.activeTool?.kind === 'blowtorch' && !sideView) {
      const turn = clamp(
        (heldKeys.has('KeyA') ? 1 : 0) - (heldKeys.has('KeyD') ? 1 : 0) + aim.yaw, -1, 1);
      aimDeltaYaw = turn * TORCH_TURN_SPEED * stepDt + pendingAimDeltaYaw;
      // W/S tilt it too, as they do in Side View
      const tilt = clamp(
        (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0) + aim.pitch, -1, 1);
      aimDeltaPitch = tilt * KEY_AIM_PITCH_SPEED * stepDt + pendingAimDeltaPitch;
      moveX = 0;
      moveZ = 0;
    }
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;

    // 3D Tabletop: with the rope selected the ball aims at the block under the mouse pointer
    if (['KeyI', 'KeyJ', 'KeyK', 'KeyL'].some((k) => heldKeys.has(k))) pointingPaused = true;
    let pointing = false;
    if (
      active &&
      hybridCamera.mode === 'tabletop' &&
      view.selectedWeapon === 'rope' &&
      isHumanActing() &&
      !pointingPaused &&
      !hybridCamera.freeLook &&
      !dragState.active &&
      pointerOverCanvas &&
      lastPointerClient
    ) {
      const ray = pointerRay(lastPointerClient.x, lastPointerClient.y);
      const hit = ray && raycastVoxels(view.grid, ray.origin, ray.dir, PLACEMENT_RAY_MAX_DIST);
      if (hit?.hit) {
        const delta = pointingDelta(active, hit.point, hit.normal);
        aimDeltaYaw = delta.yaw;
        aimDeltaPitch = delta.pitch;
        pointing = true;
      }
    }

    // 3D guns: near an enemy in range the sight snaps on and follows, until it is steered away
    const gun = view.selectedWeapon;
    if (active && !sideView && isGun(gun) && view.activeTool === null && fortPlacement === null && isHumanActing()) {
      const viewerTeam = view.getViewerTeamIndex();
      const turn = gunLock.step(
        `${view.turnCount}:${active.id}`,
        view.grid,
        view.units.filter((u) => view.fog.isUnitVisibleToTeam(viewerTeam, u)),
        active,
        GUNS[gun].lockRange,
        { yaw: aimDeltaYaw, pitch: aimDeltaPitch },
        stepDt,
        heldKeys.has('KeyF'),
        hybridCamera.aimScale,
      );
      aimDeltaYaw = turn.yaw;
      aimDeltaPitch = turn.pitch;
    } else if (view.activeTool?.kind === 'smg') {
      aimDeltaPitch += gunLock.steady(view.activeTool.shotsFired);
    } else {
      gunLock.reset();
    }

    if (
      activeSession.mode === 'online' &&
      view.isLocalPlayerControllingTurn() &&
      view.activeTool?.kind !== 'smg' &&
      view.activeTool?.kind !== 'drill'
    ) {
      if (aimDeltaYaw !== 0 || aimDeltaPitch !== 0) {
        if (active && active.alive) {
          activeSession.setLocalAim?.(
            active.aimYaw + aimDeltaYaw,
            active.aimPitch + aimDeltaPitch,
          );
        }
      }
      aimDeltaYaw = 0;
      aimDeltaPitch = 0;
    }

    // Space does nothing while picking a spot, so a stray press can't hop the ball
    const jump =
      !awaitingPick &&
      (pendingJump || (usesHeldJump(view.activeTool) && heldKeys.has('Space')));
    pendingJump = false;
    const longJump = !awaitingPick && pendingLongJump;
    const backflip = !awaitingPick && pendingBackflip;
    pendingBackflip = false;
    pendingLongJump = false;

    const fireHeld =
      fortPlacement === null &&
      heldKeys.has('KeyF') &&
      !fireReleaseSuppressed &&
      view.phase === 'ACTING' &&
      view.selectedWeapon !== 'airstrike' &&
      view.selectedWeapon !== 'napalm_strike' &&
      view.selectedWeapon !== 'teleport' &&
      view.selectedWeapon !== 'girder' &&
      !isSuperStrikeWeapon(view.selectedWeapon);

    // Online: time the hold locally so the release can report the charge the player actually saw.
    let releaseCharge: number | undefined;
    if (activeSession.mode === 'online') {
      const holdKey = `${view.phase}:${view.activeUnitId}`;
      if (holdKey !== onlineHoldKey) {
        onlineHoldKey = holdKey;
        onlineHoldStartMs = null;
      }
      if (fireHeld && onlineHoldStartMs === null) {
        onlineHoldStartMs = performance.now();
      } else if (!fireHeld && onlineHoldStartMs !== null) {
        const heldSeconds = (performance.now() - onlineHoldStartMs) / 1000;
        releaseCharge = clamp(heldSeconds / CHARGE_DURATION, 0, 1);
        onlineHoldStartMs = null;
      }
    }

    return {
      moveX,
      moveZ,
      jump,
      backflip,
      longJump,
      reel: hanging ? reelInput(heldKeys, sideView) : isSwimming(view) ? swimInput(heldKeys) : 0,
      aimDeltaYaw,
      aimDeltaPitch,
      fireHeld,
      releaseCharge,
      // Pointing and a gun's lock hold the aim, so walking mustn't turn it
      strafe: Boolean(aimRelative) || pointing || gunLock.targetId !== null,
    };
  };

  /** What the game controller's buttons mean right now, and whether the touch buttons show. */
  const padMode = (): PadMode | null => {
    // no editing by controller, but its buttons can be reached, so it is possible to get out
    if (appMode === 'editor') return 'menu';
    const view = session?.view ?? null;
    if (appMode !== 'match' || !view || paused || endOverlay.isOpen() || view.phase === 'MATCH_OVER') return 'menu';
    if (matchHud.isArsenalDrawerOpen()) return 'menu';
    return isAwaitingPick() || fortPlacement !== null ? 'pick' : 'play';
  };
  const pollGamepad = connectGamepad(
    diorama.canvas,
    padMode,
    () => Boolean(session?.view.isCharging) && isHumanControlling(),
    () => {
      const view = session?.view;
      if (!session || !view || !isHumanActing() || view.activeTool !== null || !view.homingTarget) return false;
      if (view.selectedWeapon !== 'homing' && view.selectedWeapon !== 'falcon') return false;
      session.clearHomingTarget();
      return true;
    },
    skipOwnTurn,
  );

  // Phones and tablets: a coarse pointer, or the first real touch on a hybrid screen
  const touchControls = new TouchControls(appRoot, {
    key: (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true })),
    cancelShot: () => {
      if (!session?.view.isCharging || !isHumanControlling()) return false;
      cancelActiveCharge();
      return true;
    },
  });
  let touching = false;
  const useTouch = (on: boolean): void => {
    touching = on;
    document.documentElement.classList.toggle('touch', on);
  };
  const touchFirst = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  if (touchFirst) useTouch(true);
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') useTouch(true);
      // a touch laptop goes back to its own screen as soon as the mouse is used
      else if (e.pointerType === 'mouse' && !touchFirst) useTouch(false);
    },
    true,
  );

  // Fixed-timestep simulation + render loop
  const frame = (now: number): void => {
    requestAnimationFrame(frame);

    // Never step or handle input on blended render state (normally already restored below)
    renderInterp.restore();

    const rawDt = Math.max(0, (now - lastFrameMs) / 1000);
    lastFrameMs = now;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);
    elapsedTime += frameDt;
    pollGamepad(frameDt);
    const controls = padMode();
    touchControls.show(touching && (controls === 'play' || controls === 'pick'));

    const activeSession = session;
    const view = activeSession?.view ?? null;

    if (activeSession !== null && view !== null) {
      if (activeSession.mode === 'local') {
        const simRunning = !paused && !endOverlay.isOpen() && view.phase !== 'MATCH_OVER';

        if (simRunning) {
          // Fast-forward takes more of the same fixed steps, so a CPU turn plays out identically.
          const speed = fastForwardFactor(view, heldKeys.has('Space'));
          simAccumulator = Math.min(simAccumulator + frameDt * speed, MAX_ACCUMULATOR * speed);

          while (simAccumulator >= FIXED_DT) {
            simAccumulator -= FIXED_DT;

            const controlling =
              view.isLocalPlayerControllingTurn() &&
              (view.phase === 'ACTING' || view.phase === 'RETREAT');
            const humanInput = controlling ? buildHumanInput(activeSession, FIXED_DT) : null;
            if (!controlling) dropInput(view);

            renderInterp.capture(view);
            const events = activeSession.step(FIXED_DT, humanInput);

            const nowThinking = activeSession.isCpuThinking?.() ?? false;
            if (nowThinking && !wasCpuThinking && view.activeUnitId) {
              const activeTeam = view.teams[view.activeTeamIndex];
              const activeCpuUnit = view.getActiveUnit();
              const viewer = view.getViewerTeamIndex();
              if (
                activeTeam &&
                activeCpuUnit &&
                view.fog.isUnitVisibleToTeam(viewer, activeCpuUnit)
              ) {
                speechBubbles.push(view.activeUnitId, '...', activeTeam.color);
              }
            }
            wasCpuThinking = nowThinking;

            processSimEvents(events);

            if (activeSession.view.phase === 'MATCH_OVER') {
              break;
            }
            // A human's turn starts at normal speed, not with the rest of the fast frame.
            if (speed > 1 && fastForwardFactor(view, true) === 1) {
              simAccumulator %= FIXED_DT;
              break;
            }
          }
        }
        // Draw between the last two sim steps so motion and aim stay smooth at any frame rate
        renderInterp.apply(view, simAccumulator / FIXED_DT);
      } else {
        // Online mode: NEVER freeze interpolation or server event draining when Pause menu is open;
        // only block local player gameplay inputs while paused or overlay is open.
        const canControl = isHumanControlling();
        const humanInput = canControl ? buildHumanInput(activeSession, frameDt) : null;
        if (!canControl) {
          onlineHoldStartMs = null;
          dropInput(view);
        }
        const events = activeSession.step(frameDt, humanInput);
        processSimEvents(events);
      }

      noteToolEnd(activeSession.view);
      lookWithArrows(frameDt);
      turnWithKeys(frameDt);
      easeZoom(frameDt);

      // Incremental dirty chunk meshing after explosions
      diorama.mesher.syncDirtyChunks(view.grid);

      // Continuous charge hum audio
      const humActive =
        !paused && !endOverlay.isOpen() && view.phase === 'ACTING' && view.isCharging;
      sound.updateChargeHum(humActive, view.chargeRatio);

      // Water level, Fog of War GPU texture & hybrid camera update
      diorama.setWaterLevel(view.waterLevel);
      const viewerTeam = view.getViewerTeamIndex();
      const fogGrid = viewerTeam !== null ? view.fog.getGrid(viewerTeam) : null;
      if (viewerTeam !== lastViewerTeamIndex) {
        lastViewerTeamIndex = viewerTeam;
        diorama.fogTexture.setEnabled(viewerTeam !== null);
        diorama.fogTexture.resetImmediate(fogGrid);
      } else {
        diorama.fogTexture.setEnabled(viewerTeam !== null);
        diorama.fogTexture.update(fogGrid, frameDt);
      }

      // First person sees too little to pick a target (homing, falcon): pick it from above
      if (hybridCamera.mode === 'fps' && isTargetNeeded()) hybridCamera.setMode('tabletop');
      if (!canFreeLook()) setFreeLook(false);
      hybridCamera.setFreeTarget(isAwaitingPick());
      if (hybridCamera.mode === 'side') {
        hybridCamera.setSideInset(matchHud.leftPanelShare());
        // the rope's anchor while hanging, else the hold the ring marks
        const hung = isHanging(view) && view.activeTool?.kind === 'rope' ? view.activeTool.pivots[0] : null;
        hybridCamera.setRopePoint(hung ?? ropeRingHold(view)?.point ?? null);
      }
      const { activeUnitOpacity, hideActiveIndicators, fpsActive } = hybridCamera.update(
        diorama.camera,
        view,
        view.grid,
        frameDt,
      );

      // Strict Tabletop-only Roof-Cutaway (MUST be false in FPS, Behind-the-Ball, and Setup)
      const active = view.getActiveUnit();
      const cutawayAllowed =
        hybridCamera.mode === 'tabletop' &&
        !fpsActive &&
        active !== null &&
        active.alive &&
        view.fog.isUnitVisibleToTeam(viewerTeam, active) &&
        (hasRoofOverhead(view.grid, active.pos) || hybridCamera.sightBlocked);
      diorama.fogTexture.setCutaway(cutawayAllowed, active?.pos);

      // Sync countryball meshes, nameplates, projectiles, mines, crates, aim arrow & VFX
      syncAllUnitVisuals(elapsedTime, activeUnitOpacity, hideActiveIndicators, viewerTeam);
      effects.syncEntities(view, elapsedTime, fpsActive, viewerTeam, hybridCamera.aimScale);

      // Forts placement preview & hovered building badge illumination
      if (
        fortPlacement !== null &&
        (!isHumanActing() ||
          view.forts === null ||
          view.forts.fortActionUsedThisTurn ||
          view.activeTool !== null ||
          view.isCharging ||
          isShotgunMidBurst(view))
      ) {
        clearFortPlacement();
      }
      if (fortPlacement !== null && view.forts !== null) {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        const fortTeam = view.getLocalTeamIndex() ?? view.activeTeamIndex;
        const pick = pickFortTarget(
          placementHoverHit?.point ?? null,
          fortPlacement,
          view.forts,
          fortTeam,
        );
        if (fortPlacement.mode === 'build') {
          hoveredFortBuildingId = null;
          if (pick?.kind === 'slot') {
            const valid = isFortBuildTargetValid(view, pick.slot, fortPlacement.kind, fortTeam);
            fortRenderer.setBuildPreview(
              true,
              pick.slot,
              fortPlacement.kind,
              valid,
              pick.bridgeTargetSlot,
            );
          } else {
            fortRenderer.setBuildPreview(false, null, null, false, null);
          }
        } else {
          fortRenderer.setBuildPreview(false, null, null, false, null);
          hoveredFortBuildingId = pick?.kind === 'building' ? pick.building.id : null;
        }
      } else {
        hoveredFortBuildingId = null;
        fortRenderer.setBuildPreview(false, null, null, false, null);
      }

      fortRenderer.sync(view, elapsedTime, viewerTeam, hoveredFortBuildingId);

      // Unified placement previews (Airstrike / Homing Beacon / Teleport Beam)
      const placementMode = getPlacementMode();
      if (placementMode === 'airstrike' || placementMode === 'napalm_strike') {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        effects.setAirstrikePreview(
          placementHoverHit !== null,
          placementHoverHit?.point ?? null,
          sweepYawFor(view.grid),
          view.grid,
          view.waterLevel,
          placementMode === 'napalm_strike',
        );
      } else {
        effects.setAirstrikePreview(
          false,
          null,
          sweepYawFor(view.grid),
          view.grid,
          view.waterLevel,
          false,
        );
      }

      if (placementMode === 'teleport') {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        if (placementHoverHit) {
          const check = view.validateTeleportTarget(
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
            view.grid,
            view.waterLevel,
            view.units,
            view.fog,
            view.getActiveUnit()?.teamIndex ?? null,
          );
          effects.setBridgePreview(true, check.voxels, check.valid);
        } else {
          effects.setBridgePreview(false, [], false);
        }
      } else {
        effects.setBridgePreview(false, [], false);
      }

      if (placementMode === 'super_strike' && isSuperStrikeWeapon(view.selectedWeapon)) {
        placementHoverHit = lastPointerClient
          ? raycastPlacementSurface(lastPointerClient.x, lastPointerClient.y, false)
          : null;
        effects.setSuperStrikePreview(
          placementHoverHit !== null,
          view.selectedWeapon,
          placementHoverHit?.point ?? null,
          view.grid,
        );
      } else {
        effects.setSuperStrikePreview(false, null, null);
      }

      if (placementMode === null && fortPlacement === null) {
        placementHoverHit = null;
      }

      let homingBeaconPos: Vec3 | null = null;
      if (
        fortPlacement === null &&
        isHumanActing() &&
        view.activeTool === null &&
        (view.selectedWeapon === 'homing' || view.selectedWeapon === 'falcon') &&
        view.homingTarget
      ) {
        homingBeaconPos = view.homingTarget;
      } else if (gunLock.targetId !== null && isHumanActing()) {
        homingBeaconPos = view.units.find((u) => u.id === gunLock.targetId)?.pos ?? null;
      } else if (view.phase === 'RESOLVING') {
        const homingProj = view.projectiles.find((p) => p.homingTarget);
        if (
          homingProj?.homingTarget &&
          (viewerTeam === null || view.fog.isPointVisible(viewerTeam, homingProj.homingTarget))
        ) {
          homingBeaconPos = homingProj.homingTarget;
        }
        if (!homingBeaconPos) {
          const falconCritter = view.activeCritters.find(
            (c) => c.kind === 'falcon' && c.targetPos,
          );
          if (
            falconCritter?.targetPos &&
            (viewerTeam === null ||
              falconCritter.ownerTeamIndex === viewerTeam ||
              view.fog.isPointVisible(viewerTeam, falconCritter.targetPos))
          ) {
            homingBeaconPos = falconCritter.targetPos;
          }
        }
      }
      effects.setHomingBeacon(homingBeaconPos !== null, homingBeaconPos);

      const freezeVisuals = paused && activeSession.mode === 'local';
      effects.update(freezeVisuals ? 0 : frameDt);
      shotGhost.update(view, shotGhostOn);
      fortRenderer.update(freezeVisuals ? 0 : frameDt);
      updateDeathsAndGraves(view, freezeVisuals ? 0 : frameDt);

      // Live FPS Sniper target distance raycast (up to 105 voxels)
      let fpsTargetDistance: number | null = null;
      if (fpsActive && view.selectedWeapon === 'sniper' && active && active.alive) {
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
        const voxelHit = raycastVoxels(view.grid, eyeOrigin, aimDir, SNIPER_RANGE_MAX_DIST);
        const visibleUnits = view.units.filter(
          (u) => u.alive && view.fog.isUnitVisibleToTeam(viewerTeam, u),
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
      matchHud.setViewYaw(hybridCamera.getCameraYaw());
      matchHud.update(
        view,
        hybridCamera.mode,
        sound.isMuted(),
        fpsActive,
        fpsTargetDistance,
        getCurrentBridgeShape(),
        getCurrentNetStatus(),
        hybridCamera.freeLook,
        hybridCamera.scopeZoom,
      );
      const viewW = diorama.canvas.clientWidth || window.innerWidth || 1;
      const viewH = diorama.canvas.clientHeight || window.innerHeight || 1;
      const radarScan = visibleRadarScan(view, viewerTeam);
      radarOverlay.update(
        radarScan,
        diorama.camera,
        viewW,
        viewH,
        radarScan && radarScan.pings.length > 0 ? matchHud.panelRects() : [],
      );
      speechBubbles.update(
        freezeVisuals ? 0 : frameDt,
        view.units,
        diorama.camera,
        viewW,
        viewH,
        (u) => view.fog.isUnitVisibleToTeam(viewerTeam, u),
      );

      // Match over modal trigger
      if (view.phase === 'MATCH_OVER' && !matchOverShown) {
        matchOverShown = true;
        sound.updateChargeHum(false, 0);
        const isOnline = activeSession.mode === 'online';
        newSkins = countForSkins();
        endOverlay.showMatchOver(view, {
          isOnline,
          isHost: isOnline ? isLocalHost() : false,
          unlocked: newSkins,
        });
      }
    } else if (appMode === 'editor' && editorSession !== null) {
      const pointerLocked = isPointerLocked();
      const fastFlyActive = editorFastFly || wSprintActive;

      if (editorCreativeFly) {
        if (!isEditableElementFocused(null)) {
          const { forward, right, up } = flyInput(heldKeys);
          if (forward !== 0 || right !== 0 || up !== 0) {
            hybridCamera.moveEditorFly(forward, right, up, fastFlyActive, frameDt);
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
        // Continuous WASD world pan in Tabletop Orbit
        if (!isEditableElementFocused(null)) {
          const forwardInput = (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0);
          const rightInput = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);
          if (forwardInput !== 0 || rightInput !== 0) {
            hybridCamera.panByInput(forwardInput, rightInput, frameDt);
          }
        }

        if (!editorSculpting && !editorSession.grid.strip) {
          hybridCamera.followGround(editorSession.grid, editorSession.waterLevel, frameDt);
        }
        diorama.mesher.syncDirtyChunks(editorSession.grid);
        hybridCamera.update(diorama.camera, null, editorSculpting ? editorSession.aimGrid : editorSession.grid, frameDt);

        if (lastPointerClient && (pointerOverCanvas || editorSculpting)) {
          editorHoverHit = raycastEditorCursor(lastPointerClient.x, lastPointerClient.y);
        } else if (!editorSculpting) {
          editorHoverHit = null;
        }
        if (editorSculpting && isHillTool(editorSession.tool) && editorHoverHit) {
          editorSession.holdRaise(
            frameDt,
            editorSession.brushCenter(editorHoverHit.point, editorHoverHit.normal),
            editorHoverHit.normal,
            getEditorCameraDir(),
          );
          diorama.mesher.syncDirtyChunks(editorSession.grid);
        }
      }

      diorama.fogTexture.setCutaway(
        editorXrayEnabled && editorHoverHit !== null,
        editorHoverHit?.point,
      );

      // Side on, the cursors are drawn on the front face, where the pointer is read
      const { strip, sizeZ } = editorSession.grid;
      const onFront = (p: Vec3 | null, z: number): Vec3 | null => (p && strip ? { ...p, z } : p);
      const useBlockCursor =
        !editorSession.mirrorPicking &&
        editorSession.singleBlock &&
        (editorSession.tool === 'add' || editorSession.tool === 'carve');
      if (useBlockCursor) {
        const { breakVoxel, placeVoxel } = computeBlockTargets(
          editorHoverHit,
          editorSession.grid,
          editorSession.waterLevel,
        );
        editorRenderer.updateBlockCursor(
          breakVoxel !== null || placeVoxel !== null,
          onFront(breakVoxel, sizeZ - 1),
          onFront(placeVoxel, sizeZ - 1),
          editorSession.material,
        );
      } else {
        editorRenderer.updateBlockCursor(false, null, null, editorSession.material);
        const brushPos =
          editorHoverHit && !editorSession.mirrorPicking && editorSession.tool !== 'box' && !isStampTool(editorSession.tool)
          ? editorSession.brushCenter(editorHoverHit.point, editorHoverHit.normal)
          : null;
        const tunnelDir =
          editorSession.tool === 'tunnel' && editorHoverHit
            ? computeEditorTunnelDir(editorSession, editorHoverHit.normal)
            : null;
        editorRenderer.updateBrushCursor(
          brushPos !== null,
          onFront(brushPos, sizeZ),
          editorSession.shape,
          editorSession.dabRadius,
          editorSession.tool,
          editorSession.material,
          tunnelDir,
        );
      }

      const hoveredPin =
        (pointerOverCanvas && lastPointerClient
          ? drawnEditorPin(lastPointerClient.x, lastPointerClient.y, editorHoverHit)
          : null) ??
        (editorHoverHit !== null
          ? editorSession.findNearestSpawn(editorHoverHit.point, SPAWN_HOVER_RADIUS)
          : null);
      const sessionRef = editorSession;
      editorRenderer.syncSpawnPins(
        sessionRef.spawns,
        (pin) => sessionRef.validateSpawnPin(pin),
        hoveredPin?.id ?? null,
        elapsedTime,
        diorama.camera.position,
      );
      editorRenderer.syncFortMarkers(
        sessionRef.fortSlots,
        sessionRef.fortSlotsVersion,
        sessionRef.getFortValidation(),
        sessionRef.fortBridgeSourceId,
        elapsedTime,
      );
      if (!editorCreativeFly && !sessionRef.mirrorPicking && isFortEditorTool(sessionRef.tool)) {
        const fortPreview = editorHoverHit
          ? sessionRef.previewFortPlacement(editorHoverHit.point)
          : null;
        editorRenderer.setFortHoverPreview(
          fortPreview,
          sessionRef.tool,
          sessionRef.fortSlots,
          sessionRef.fortBridgeSourceId,
          editorHoverHit?.point ?? null,
        );
        let fortHint: string | null = null;
        if (fortPreview && !fortPreview.valid && fortPreview.reason) {
          fortHint = fortPreview.reason;
        } else if (sessionRef.tool === 'fort_bridge' && sessionRef.fortBridgeSourceId !== null) {
          if (fortPreview?.action === 'unlink') {
            fortHint = 'Click to unlink Bridge';
          } else if (fortPreview?.action === 'link') {
            fortHint = 'Click to link Bridge';
          } else {
            fortHint = 'Click destination slot to link Bridge';
          }
        } else if (fortPreview?.action === 'remove') {
          fortHint =
            sessionRef.tool === 'fort_keep'
              ? 'Click to remove Keep'
              : 'Click to remove Build Slot';
        }
        editorOverlay.setFortHoverHint(fortHint);
      } else {
        editorRenderer.setFortHoverPreview(null, sessionRef.tool, sessionRef.fortSlots, null, null);
        editorOverlay.setFortHoverHint(null);
      }

      // Box tool: the dragged box with its size, or the block the box would start at.
      // Re-aimed every frame, so moving the camera mid-drag moves the far corner too
      if (sessionRef.boxDragging && editorCreativeFly) {
        sessionRef.dragBox(diorama.camera.position, getEditorCameraDir(), CREATIVE_BRUSH_REACH);
      } else if (sessionRef.boxDragging && lastPointerClient) {
        const ray = pointerRay(lastPointerClient.x, lastPointerClient.y);
        if (ray) sessionRef.dragBox(ray.origin, ray.dir);
      }
      let boxRange = sessionRef.boxPreview;
      if (boxRange) {
        const { min, max } = boxRange;
        const across = `${max.x - min.x + 1} × ${max.y - min.y + 1}`;
        editorOverlay.setFortHoverHint(strip ? across : `${across} × ${max.z - min.z + 1}`);
      } else if ((sessionRef.tool === 'box' || sessionRef.capturingObject) && !sessionRef.mirrorPicking && editorHoverHit) {
        boxRange = sessionRef.boxHover(editorHoverHit);
      }
      // While something is carried, the outline stays on its old spot
      editorRenderer.updateBoxPreview(boxRange ?? sessionRef.carrying);

      const stampHit = isStampTool(sessionRef.tool) && !sessionRef.mirrorPicking ? editorHoverHit : null;
      const stampOverlaps = stampHit !== null && sessionRef.stampOverlaps(stampHit);
      if (stampOverlaps) editorOverlay.setFortHoverHint('Runs into something already here');
      editorRenderer.updateObjectPreview(
        stampHit ? sessionRef.placedShape : null,
        stampHit ? sessionRef.stampOrigin(stampHit) : null,
        sessionRef.biome,
        stampOverlaps,
      );
      const keepHalf = sessionRef.mirrorPicking ? mirrorHalfAt(editorHoverHit?.point) : null;
      editorRenderer.updateMirrorGuide(
        sessionRef.mirrorPicking
          ? {
              sizeX: sessionRef.grid.sizeX,
              sizeZ: sessionRef.grid.sizeZ,
              y: sessionRef.waterLevel + 0.3,
              replace: keepHalf === 'low' ? 'high' : keepHalf === 'high' ? 'low' : null,
            }
          : null,
      );
      editorRenderer.updateCentreLine(editorCentreLine ? sessionRef.grid : null, sessionRef.waterLevel);
      if (sessionRef.mirrorPicking) {
        editorOverlay.setFortHoverHint('Click the half to keep');
      } else if (sessionRef.capturingObject && !sessionRef.boxDragging && sessionRef.tool !== 'move') {
        editorOverlay.setFortHoverHint('Drag around what you built');
      }

      editorOverlay.sync(
        sessionRef,
        editorXrayEnabled,
        editorHoverHit?.point ?? null,
        editorCreativeFly,
        pointerLocked,
        fastFlyActive,
        pointerLocked &&
          editorHoverHit === null &&
          raycastEditorFromNdc(0, 0, EDITOR_RAY_MAX_DIST, false) !== null,
        editorCentreLine,
      );
    } else {
      // Live 3D Setup Preview turntable
      diorama.fogTexture.setCutaway(false);
      hybridCamera.update(diorama.camera, null, previewGrid, frameDt);
    }

    diorama.fitSideFog(); // Side View: haze and near/far planes from the camera's distance to the strip
    diorama.update(elapsedTime, frameDt);
    diorama.render();
    renderInterp.restore();
  };

  requestAnimationFrame(frame);
}

bootstrap();
