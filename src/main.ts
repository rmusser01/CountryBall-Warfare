import './style.css';
import { ObjectLibrary } from './storage/ObjectLibrary';
import { lobbyPreviewKey, inferBoardSize } from './ui/lobbyPreview';
import { connectGamepad, type PadMode } from './ui/gamepad';
import { TouchControls } from './ui/TouchControls';
import { createTurnAlert } from './ui/turnAlert';
import { fastForwardFactor } from './ui/fastForward';
import { dragAction } from './ui/targetPan';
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
import { createCountryPreview } from './render/CountryPreview';
import { DioramaScene } from './render/DioramaScene';
import { EditorRenderer } from './render/EditorRenderer';
import { EffectsRenderer } from './render/EffectsRenderer';
import { FortRenderer } from './render/FortRenderer';
import { GraveField } from './render/GraveField';
import { HybridCamera } from './render/HybridCamera';
import { RenderInterpolator } from './render/RenderInterpolator';
import { EditorSession } from './sim/editor/EditorSession';
import { MatchEngine } from './sim/game/MatchEngine';
import {
  FIXED_DT,
  seaOf,
  type MapSizeId,
  type MatchConfig,
  type TeamConfig,
  type LoserSoundId,
  type VictorySoundId,
} from './sim/game/Types';
import { countryMapKey, resolveCountryMap } from './sim/voxel/CountryShapes';
import { generateIsland } from './sim/voxel/IslandGenerator';
import { VoxelGrid } from './sim/voxel/VoxelGrid';
import { CustomMapStore, mapFitsMode } from './storage/CustomMapStore';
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
import { ShotGhost } from './render/ShotGhost';
import { visibleCustomNations, visibleMedia } from './ui/teamMedia';
import { assetUrl } from './net/TeamLibraryFormat';
import { EditorDraftStore } from './storage/EditorDraftStore';
import { mapSizeError } from './sim/editor/CustomMapFormat';
import { EditorOverlay } from './ui/EditorOverlay';
import { EndOverlay } from './ui/EndOverlay';
import { LobbyOverlay } from './ui/LobbyOverlay';
import { practiceConfig } from './sim/game/Practice';
import { playedTeams, recordFinishedMatch } from './storage/SkinProgress';
import { loadPracticeSeed, savePracticeSeed } from './storage/PracticeSeed';
import { PracticePanel } from './ui/PracticePanel';
import { MatchHud, type MatchHudNetStatus } from './ui/MatchHud';
import { SetupOverlay, type PreviewParams } from './ui/SetupOverlay';
import { RadarOverlay } from './ui/RadarOverlay';
import { SpeechBubbles } from './ui/SpeechBubbles';
import { clamp } from './sim/core/math';
import {
  type App,
  type AppMode,
  Pointer,
  isEditableElementFocused,
  PLACEMENT_CLICK_DRAG_PX,
} from './app/App';
import { MapChoice, cloneFortSlotDefs, generateRandomSeed } from './app/MapChoice';
import { createSetupPreview, stampPreviewFortsOnClone } from './app/SetupPreview';
import { NetBanner } from './app/NetBanner';
import { drawEditorFrame } from './app/EditorFrame';
import { createEditorCallbacks } from './app/EditorCallbacks';
import { createEditorFiles } from './app/EditorFiles';
import { createEditorMode } from './app/EditorMode';
import { createMatchScene } from './app/MatchScene';
import { createPlacement } from './app/Placement';
import { createPlayerControls } from './app/PlayerControls';

const MAX_FRAME_DT = 0.1;
const MAX_ACCUMULATOR = FIXED_DT * 6;
/** A finger tapping wanders further than a mouse clicking. */
const PLACEMENT_TAP_DRAG_PX = 14;

const GAME_PREVENT_DEFAULT_CODES = new Set<string>([
  'Space',
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Backspace',
]);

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

function bootstrap(): void {
  const appRoot = document.getElementById('app') ?? document.body;
  // filled in as each part is built, all before the first frame
  const app = {} as App;
  app.banner = new NetBanner();
  app.mapChoice = new MapChoice();
  app.pointer = new Pointer();

  // Core rendering, camera, audio, storage, and UI subsystems
  const diorama = (app.diorama = new DioramaScene(appRoot));
  const effects = (app.effects = new EffectsRenderer());
  diorama.scene.add(effects.group);
  const shotGhost = (app.shotGhost = new ShotGhost());
  diorama.scene.add(shotGhost.points);
  const fortRenderer = (app.fortRenderer = new FortRenderer());
  diorama.scene.add(fortRenderer.group);
  const graveField = (app.graveField = new GraveField());
  diorama.scene.add(graveField.root);

  const editorRenderer = (app.editorRenderer = new EditorRenderer());
  diorama.scene.add(editorRenderer.group);

  let landPack = loadLandPack();
  const showLandPack = (next: SavedLandPack): void => {
    landPack = next;
    diorama.mesher.setPack(next.pack);
    editorRenderer.setLandPack(next.pack);
  };
  showLandPack(landPack);

  app.matchScene = createMatchScene(app);

  const hybridCamera = (app.camera = new HybridCamera());
  const sound = (app.sound = new SoundEngine());
  const savedAudio = loadAudio();
  if (savedAudio) {
    sound.setVolume(savedAudio.volume);
    sound.setMuted(savedAudio.muted);
  }
  const rememberAudio = (): void => saveAudio({ volume: sound.getVolume(), muted: sound.isMuted() });
  const speechBubbles = (app.speechBubbles = new SpeechBubbles(appRoot));
  const radarOverlay = (app.radarOverlay = new RadarOverlay(appRoot));
  const customMapStore = new CustomMapStore();
  const mapLibrary = (app.mapLibrary = new MapLibrary({
    local: customMapStore,
    savedBy: () => loadPlayerName() ?? 'Commander',
  }));
  const teamLibrary = (app.teamLibrary = new TeamLibrary({ savedBy: () => loadPlayerName() ?? 'Commander' }));
  const countryLibrary = (app.countryLibrary = new CountryLibrary({ savedBy: () => loadPlayerName() ?? 'Commander' }));
  const uploadAsset = async (blob: Blob, type: 'image/png' | 'audio/wav'): Promise<string> => {
    const r = await teamLibrary.uploadAsset(blob, type);
    if (!r.ok) throw new Error(r.error);
    return r.id;
  };
  app.draftStore = new EditorDraftStore();
  app.objectLibrary = new ObjectLibrary();

  // Mode and match state
  let appMode: AppMode = 'setup';
  let returnToEditorAfterMatch = false;

  let session: ActiveMatchSession | null = null;
  let onlineRemoteView: RemoteMatchView | null = null;
  let lastMatchConfig: MatchConfig | null = null;
  let wasCpuThinking = false;
  let paused = false;
  let matchOverShown = false;
  let newSkins: string[] = []; // unlocked by the match on the end screen

  let lastLobbyPreviewKey: string | null = null;
  let lobbyCustomMapPreviewId: string | null = null;
  let lobbyRoomActive = false;
  let suppressLobbyDisconnectNotice = false;
  let silentAutoRejoinInFlight = false;

  // stand-in until modes get their own module
  app.modes = {
    get mode() {
      return appMode;
    },
    get session() {
      return session;
    },
    get paused() {
      return paused;
    },
    get elapsedTime() {
      return elapsedTime;
    },
    get onlineLocalTeamIndex() {
      return onlineRemoteView?.localTeamIndex;
    },
    netStatus: () => getCurrentNetStatus(),
    clearCpuThinking: () => {
      wasCpuThinking = false;
    },
    playtest: (config, grid) => {
      returnToEditorAfterMatch = true;
      startMatch(config, grid);
    },
    returnToSetup: () => returnToSetup(),
  };
  app.setupPreview = createSetupPreview(app);
  app.editor = createEditorMode(app);
  app.editorFiles = createEditorFiles(app);
  app.placement = createPlacement(app);
  const playerControls = (app.controls = createPlayerControls(app));

  app.drag = {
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

  // Fixed-timestep clock state
  let simAccumulator = 0;
  const renderInterp = (app.renderInterp = new RenderInterpolator());
  let elapsedTime = 0;
  let lastFrameMs = performance.now();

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

  const practicePanel = (app.practicePanel = new PracticePanel(appRoot, {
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
  }));

  const startRange = (seed: string | undefined, mode: 'classic' | 'side'): void => {
    app.setupPreview.markDirty(); // the last range may be full of craters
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
      bannerText: isReconnecting ? 'Connection lost — reconnecting...' : app.banner.text,
      bannerWarn: isReconnecting ? true : app.banner.warn,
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

  window.addEventListener('beforeunload', (e) => {
    if (!app.editor.session?.dirty) return;
    app.editorFiles.saveDraft();
    e.preventDefault();
    e.returnValue = '';
  });
  window.addEventListener('pagehide', () => {
    fortRenderer.dispose();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') app.editorFiles.saveDraft();
    // The warning raised while hidden has expired unseen: show it again.
    else app.editorFiles.repeatDraftWarning();
  });

  /** A match started from the Level Editor, whose map is still open behind it. */
  const inTestMatch = (): boolean =>
    returnToEditorAfterMatch && app.editor.session !== null && session !== null && session.mode !== 'online';

  const openPauseMenu = (): void => {
    const view = session?.view ?? null;
    if (!session || !view || view.phase === 'MATCH_OVER' || endOverlay.isOpen()) return;
    paused = true;
    app.placement.clearFort();
    matchHud.closeFortBuildTray();
    matchHud.closeArsenalDrawer();
    playerControls.reset();
    sound.updateChargeHum(false, 0);
    const isOnline = session.mode === 'online';
    const isCustomMap =
      !isOnline &&
      Boolean(
        returnToEditorAfterMatch ||
          view.config.customMapId ||
          view.config.customMapName ||
          app.mapChoice.active !== null ||
          app.editor.session !== null,
      );
    endOverlay.showPause(sound.getVolume(), sound.isMuted(), isCustomMap, {
      isOnline,
      shotGhost: app.matchScene.shotGhostOn,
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
      app.setupPreview.build({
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
        app.setupPreview.adopt({ grid: lobbyPreviewGrid });
        app.setupPreview.ensureBoardSize(loaded.map.mapSize, loaded.map.waterLevel, loaded.map.view);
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
    app.setupPreview.build({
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
    app.editor.session?.commitStroke();
    app.editor.leave();
    sound.updateChargeHum(false, 0);
    app.matchScene.clear();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    matchHud.hide();
    setupOverlay.hide();
    playerControls.reset();

    clearMatchSession();
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
    app.banner.clear();

    appMode = 'lobby';
    lastLobbyPreviewKey = null;
    hybridCamera.setSetupPreview(true);
    lobbyOverlay.setCustomMaps(mapLibrary.listMaps());
    app.setupPreview.refreshLibraryFor('lobby');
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
    app.matchScene.clear();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    matchHud.hide();
    setupOverlay.hide();
    playerControls.reset();

    clearMatchSession();
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
    app.banner.clear();

    appMode = 'lobby';
    lobbyRoomActive = true;
    lastLobbyPreviewKey = null;
    app.setupPreview.markDirty();
    hybridCamera.setSetupPreview(true);
    lobbyOverlay.setCustomMaps(mapLibrary.listMaps());
    app.setupPreview.refreshLibraryFor('lobby');
    lobbyOverlay.syncRoomState(room, networkClient.getLocalPlayerId());
    lobbyOverlay.setConnectionStatus('Connected', false);
    lobbyOverlay.show();
    syncLobbyPreview(room);
  };

  const enterEditorMode = (
    fromCustomMapId?: string | null,
    initialToast?: { msg: string; isError?: boolean },
  ): void => {
    const offered = app.editorFiles.offerDraft(fromCustomMapId, (resumed) =>
      resumed ? enterEditorMode() : enterEditorMode(fromCustomMapId, initialToast),
    );
    if (offered) return;
    cancelSilentAutoRejoin();
    sound.updateChargeHum(false, 0);
    app.matchScene.clear();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    matchHud.hide();
    endOverlay.hide();
    setupOverlay.hide();
    lobbyOverlay.hide();
    playerControls.reset();

    clearMatchSession();
    app.banner.clear();
    lobbyRoomActive = false;
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;

    returnToEditorAfterMatch = false;
    appMode = 'editor';
    app.editor.enter(fromCustomMapId, initialToast);
  };

  const initMatchPresentation = (activeSession: ActiveMatchSession): void => {
    const view = activeSession.view;

    sound.updateChargeHum(false, 0);
    app.matchScene.clear();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    setupOverlay.hide();
    lobbyOverlay.hide();
    playerControls.reset();

    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    app.placement.resetForMatch();
    simAccumulator = 0;
    renderInterp.reset();

    diorama.fogTexture.setCutaway(false);
    matchHud.closeArsenalDrawer();
    matchHud.closeFortBuildTray();
    matchHud.resetForNewMatch();

    // Drain initial turn-start event cleanly
    const initialEvents = activeSession.drainEvents?.() ?? [];
    if (initialEvents.length > 0) {
      app.matchScene.handleEvents(initialEvents);
    }

    const viewerTeam = view.getViewerTeamIndex();
    app.matchScene.noteViewerTeam(viewerTeam);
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
    app.matchScene.syncUnits(elapsedTime, 1.0, false, viewerTeam);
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
      app.placement.getCurrentBridgeShape(),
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
    app.editor.leave();
    clearMatchSession();
    app.banner.clear();
    lobbyRoomActive = false;
    appMode = 'match';

    const safeConfig = cloneMatchConfig(config);
    lastMatchConfig = safeConfig;
    preloadTeamClips(safeConfig.teams);

    // Board & voxel grid handoff (custom map clone vs Forts arena vs zero-stutter Setup preview reuse)
    const sea = seaOf(safeConfig);
    const preset = app.setupPreview.ensureBoardSize(safeConfig.mapSize, safeConfig.customWaterLevel, safeConfig.gameMode, sea);

    if ((safeConfig.gameMode === 'forts' || safeConfig.gameMode === 'side') && !customGrid) {
      const localEngine = new MatchEngine(safeConfig);
      diorama.mesher.setBiome(safeConfig.biome);
      localEngine.grid.markAllDirty();
      diorama.mesher.syncDirtyChunks(localEngine.grid);
      const sidePreview: PreviewParams = {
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
      app.setupPreview.adopt({ grid: localEngine.grid, params: sidePreview });
      session = new LocalMatchSession(localEngine);
      initMatchPresentation(session);
      startPracticeControls(safeConfig);
      return;
    }

    let matchGrid: VoxelGrid;
    let matchOwnerMask: Int8Array | null = null;

    if (customGrid) {
      matchGrid = customGrid === app.mapChoice.active?.grid ? customGrid.clone() : customGrid;
      app.setupPreview.adopt({ ownerMask: null });
    } else {
      const targetResolvedCountry =
        safeConfig.preset === 'country'
          ? resolveCountryMap(safeConfig.countryMap, safeConfig.teams, safeConfig.seed)
          : null;
      const previewResolvedCountry =
        app.setupPreview.params.preset === 'country'
          ? (app.setupPreview.params.resolvedCountryMap ??
            resolveCountryMap(app.setupPreview.params.countryMap, [], app.setupPreview.params.seed))
          : null;

      const canReusePreview =
        !app.setupPreview.dirty &&
        app.setupPreview.params.gameMode === 'classic' &&
        app.setupPreview.params.seed === safeConfig.seed &&
        app.setupPreview.params.preset === safeConfig.preset &&
        app.setupPreview.params.biome === safeConfig.biome &&
        app.setupPreview.params.mapSize === preset.id &&
        Boolean(app.setupPreview.params.ropeAnchors) === Boolean(safeConfig.ropeAnchors) &&
        seaOf(app.setupPreview.params) === sea &&
        countryMapKey(previewResolvedCountry) === countryMapKey(targetResolvedCountry);

      if (canReusePreview) {
        matchGrid = app.setupPreview.grid;
        matchOwnerMask = app.setupPreview.ownerMask;
        app.setupPreview.markDirty();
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
        const classicPreview: PreviewParams = {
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
        app.setupPreview.adopt({ grid: matchGrid, ownerMask: matchOwnerMask, params: classicPreview });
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
    app.editor.leave();
    clearMatchSession();
    app.banner.clear();
    lobbyRoomActive = false;
    appMode = 'match';
    app.setupPreview.markDirty();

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

    app.setupPreview.ensureBoardSize(inferredMapSize, baseWater, init.config.gameMode, seaOf(init.config));
    diorama.mesher.setBiome(init.config.biome);
    remoteView.grid.markAllDirty();
    diorama.mesher.syncDirtyChunks(remoteView.grid);

    initMatchPresentation(session);
  };

  const restartSameSeed = (): void => {
    if (!lastMatchConfig) return;
    if (app.mapChoice.active) {
      startMatch(cloneMatchConfig(lastMatchConfig), app.mapChoice.active.grid.clone());
      return;
    }
    // Mark preview dirty so a clean un-cratered island is regenerated for the same seed
    app.setupPreview.markDirty();
    startMatch(cloneMatchConfig(lastMatchConfig));
  };

  const startNewRandomIsland = (): void => {
    if (!lastMatchConfig) return;
    returnToEditorAfterMatch = false;
    app.mapChoice.clear();
    app.editor.drop();
    const nextConfig = cloneMatchConfig(lastMatchConfig);
    delete nextConfig.customMapId;
    delete nextConfig.customMapName;
    delete nextConfig.customWaterLevel;
    delete nextConfig.customSpawns;
    delete nextConfig.customFortSlots;
    nextConfig.seed = generateRandomSeed();
    app.setupPreview.markDirty();
    startMatch(nextConfig);
  };

  const returnToSetup = (): void => {
    returnToEditorAfterMatch = false;
    app.editor.session?.commitStroke();
    app.editor.leave();
    sound.updateChargeHum(false, 0);
    app.matchScene.clear();
    effects.clear();
    fortRenderer.clear();
    speechBubbles.clear();
    radarOverlay.clear();
    endOverlay.hide();
    matchHud.hide();
    lobbyOverlay.hide();
    playerControls.reset();

    clearMatchSession();
    app.banner.clear();
    lobbyRoomActive = false;
    app.editor.drop();
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
    appMode = 'setup';

    setupOverlay.setRejoinRoomCode(networkClient.getLastSeat()?.roomCode ?? null);
    app.setupPreview.refreshMaps(app.mapChoice.selectedId);
    app.setupPreview.refreshLibraryFor('setup');
    if (app.mapChoice.selectedId !== null) {
      app.setupPreview.loadCustom(app.mapChoice.selectedId);
    } else {
      app.mapChoice.clear();
      app.setupPreview.build(setupOverlay.getPreviewParams());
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
        app.matchScene.handleEvents(drained);
      }
      app.placement.forceTabletopIfNeeded(onlineRemoteView);
      // Only server messages reach a hidden tab: the frame loop stops there.
      alertTurn(onlineRemoteView.phase === 'ACTING' && onlineRemoteView.isLocalPlayerControllingTurn());
    },
    onNotice: (text, level) => {
      if (appMode === 'match') {
        app.banner.showFor(text, level === 'warn');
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
        app.banner.showFor(message, true);
      }
    },
    onConnectionStateChange: (state: ConnectionState) => {
      if (state === 'reconnecting' || state === 'disconnected') lobbyOverlay.dropPendingRoster();
      if (appMode === 'match' && session?.mode === 'online') {
        if (state === 'reconnecting') {
          app.banner.hold('Connection lost — reconnecting...', true);
        } else if (state === 'connected') {
          if (app.banner.text === 'Connection lost — reconnecting...') {
            app.banner.clear();
          }
        } else if (state === 'disconnected') {
          app.banner.hold('Disconnected from server', true);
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
  const setupOverlay = (app.setupOverlay = new SetupOverlay(appRoot, {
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
      app.setupPreview.build(params);
    },
    onStartMatch: (config) => {
      returnToEditorAfterMatch = false;
      setHiddenCustomFlags([]);
      config.customNations = countryLibrary.customNationsFor(config.teams.flatMap((t) => t.nations));
      // The config is the word on it: the quick Side View button strips the map picked in Custom
      // Match, and the overlay only ever names a map that fits its mode.
      const targetCustomId = config.customMapId ?? null;
      if (targetCustomId !== null) {
        if (!app.mapChoice.active || app.mapChoice.active.id !== targetCustomId) {
          if (!app.setupPreview.loadCustom(targetCustomId)) {
            return;
          }
        }
        if (app.mapChoice.active) {
          const checkSession = new EditorSession({
            mapSize: config.mapSize,
            biome: config.biome,
            waterLevel: app.mapChoice.active.waterLevel ?? config.customWaterLevel,
            spawns: app.mapChoice.active.spawns ?? [],
            grid: app.mapChoice.active.grid,
          });
          if (!checkSession.hasPlayableDryLand(2)) {
            enterEditorMode(targetCustomId, {
              msg: 'Add dry terrain above water level before playing!',
              isError: true,
            });
            return;
          }

          const customConfig = cloneMatchConfig(config);
          customConfig.customMapId = app.mapChoice.active.id ?? targetCustomId;
          customConfig.customMapName = app.mapChoice.active.name ?? config.customMapName;
          customConfig.customWaterLevel = app.mapChoice.active.waterLevel ?? config.customWaterLevel;
          customConfig.customSpawns = (app.mapChoice.active.spawns ?? []).map((pin) => ({ ...pin }));
          if (
            customConfig.gameMode === 'forts' &&
            app.mapChoice.active.fortSlots &&
            app.mapChoice.active.fortSlots.length > 0
          ) {
            customConfig.customFortSlots = cloneFortSlotDefs(app.mapChoice.active.fortSlots);
          } else {
            delete customConfig.customFortSlots;
          }
          startMatch(customConfig, app.mapChoice.active.grid.clone());
          return;
        }
      }

      app.mapChoice.clear();
      app.editor.drop();
      startMatch(config);
    },
    onOpenEditor: () => {
      sound.unlock();
      enterEditorMode(app.mapChoice.selectedId);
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
        app.mapChoice.selectedId = null;
        app.mapChoice.clear();
        app.setupPreview.build(setupOverlay.getPreviewParams());
      } else {
        app.setupPreview.loadCustom(mapId);
      }
    },
    onEditCustomMap: (mapId) => {
      sound.unlock();
      enterEditorMode(mapId);
    },
    onDeleteCustomMap: async (mapId) => {
      const sessionAtStart = app.editor.session;
      const deleted = await mapLibrary.deleteMap(mapId);
      if (!deleted.ok) {
        setupOverlay.showCustomMapNotice(deleted.error, true);
        return;
      }
      if (
        appMode !== 'editor' &&
        app.editor.session !== null &&
        app.editor.session === sessionAtStart &&
        app.editor.session.mapId === mapId
      ) {
        app.editor.drop();
      }
      const wasSelected = app.mapChoice.selectedId === mapId;
      if (wasSelected) app.mapChoice.selectedId = null;
      if (appMode !== 'setup') return;
      if (wasSelected) {
        app.mapChoice.clear();
        app.setupPreview.refreshMaps(null);
        app.setupPreview.build(setupOverlay.getPreviewParams());
      } else {
        app.setupPreview.refreshMaps(app.mapChoice.selectedId);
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
        app.setupPreview.refreshMaps(fits ? imported.meta.id : app.mapChoice.selectedId);
        if (fits) app.setupPreview.loadCustom(imported.meta.id);
      }
      const where = imported.meta.view === 'side' ? 'Side View' : 'the 3D modes';
      setupOverlay.showCustomMapNotice(
        `Imported "${imported.meta.name}"!${fits ? '' : ` It is listed under ${where}.`}`,
      );
    },
  }));

  /** What the player last tried to join, so a running match can be watched instead. */
  let lastJoin: { roomCode: string; playerName: string } | null = null;
  const lobbyOverlay = (app.lobbyOverlay = new LobbyOverlay(appRoot, {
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
      setupOverlay.setCustomMaps(maps, app.mapChoice.selectedId);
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
  }));
  lobbyOverlay.setShowOthersMedia(loadShowOthersMedia());

  app.editorOverlay = new EditorOverlay(appRoot, createEditorCallbacks(app));

  const matchHud = (app.matchHud = new MatchHud(appRoot, {
    onPhrase: (index) => {
      if (session?.mode === 'online') networkClient.send({ type: 'action', kind: 'phrase', index });
    },
    onSelectWeapon: (weaponId) => {
      sound.unlock();
      if (!session || paused || endOverlay.isOpen() || !playerControls.isHumanTurn()) return;
      if (session.selectWeapon(weaponId)) {
        app.placement.applyPostWeaponSelect(weaponId);
      }
    },
    onToggleCamera: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!view || paused || endOverlay.isOpen()) return;
      if (app.placement.isTabletopForced(view)) {
        hybridCamera.setMode('tabletop');
        return;
      }
      hybridCamera.toggleMode();
    },
    onToggleFps: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!view || paused || endOverlay.isOpen()) return;
      if (app.placement.isTabletopForced(view)) {
        hybridCamera.setMode('tabletop');
        return;
      }
      hybridCamera.toggleFps();
    },
    onToggleLook: () => {
      sound.unlock();
      playerControls.setFreeLook(!hybridCamera.freeLook);
    },
    onSkipTurn: playerControls.skipOwnTurn,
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
      if (!session || !view || !playerControls.isHumanActing()) return;
      if (view.activeTool?.kind === 'jetpack') {
        session.detachJetpack();
        playerControls.holdFireUntilRelease();
      }
    },
    onDetachPogo: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!session || !view || !playerControls.isHumanActing()) return;
      if (view.activeTool?.kind === 'pogo') {
        session.detachPogo();
        playerControls.holdFireUntilRelease();
      }
    },
    onDetachParachute: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (!session || !view || !playerControls.isHumanActing()) return;
      if (view.activeTool?.kind === 'parachute') {
        session.detachParachute();
        playerControls.holdFireUntilRelease();
      }
    },
    onFortSelectBuild: (kind) => {
      sound.unlock();
      const view = session?.view ?? null;
      if (
        !session ||
        !view ||
        !playerControls.isHumanActing() ||
        !view.forts ||
        view.forts.fortActionUsedThisTurn ||
        view.activeTool !== null ||
        view.isCharging ||
        playerControls.isShotgunMidBurst(view)
      ) {
        return;
      }
      app.placement.enterFort({ mode: 'build', kind });
    },
    onFortSelectUpgrade: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (
        !session ||
        !view ||
        !playerControls.isHumanActing() ||
        !view.forts ||
        view.forts.fortActionUsedThisTurn ||
        view.activeTool !== null ||
        view.isCharging ||
        playerControls.isShotgunMidBurst(view)
      ) {
        return;
      }
      app.placement.enterFort({ mode: 'upgrade' });
    },
    onFortSelectRepair: () => {
      sound.unlock();
      const view = session?.view ?? null;
      if (
        !session ||
        !view ||
        !playerControls.isHumanActing() ||
        !view.forts ||
        view.forts.fortActionUsedThisTurn ||
        view.activeTool !== null ||
        view.isCharging ||
        playerControls.isShotgunMidBurst(view)
      ) {
        return;
      }
      app.placement.enterFort({ mode: 'repair' });
    },
    onFortCancelPlacement: () => {
      app.placement.clearFort();
    },
    onFortTrayToggle: (open) => {
      if (open) {
        hybridCamera.setMode('tabletop');
      } else {
        app.placement.clearFort();
      }
    },
  }));

  const endOverlay = (app.endOverlay = new EndOverlay(appRoot, {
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
      } else if (returnToEditorAfterMatch && app.editor.session !== null) {
        returnToEditorAfterMatch = false;
        enterEditorMode();
        return;
      }
      returnToSetup();
    },
    onEditMap: () => {
      returnToEditorAfterMatch = false;
      if (app.editor.session !== null) {
        enterEditorMode();
      } else if (lastMatchConfig?.customMapId) {
        enterEditorMode(lastMatchConfig.customMapId);
      } else if (app.mapChoice.active && lastMatchConfig) {
        app.editor.adopt(new EditorSession({
          name: lastMatchConfig.customMapName ?? 'Custom Map',
          mapSize: lastMatchConfig.mapSize,
          biome: lastMatchConfig.biome,
          waterLevel: lastMatchConfig.customWaterLevel,
          spawns: lastMatchConfig.customSpawns,
          fortSlots: app.mapChoice.active.fortSlots ? cloneFortSlotDefs(app.mapChoice.active.fortSlots) : undefined,
          grid: app.mapChoice.active.grid.clone(),
        }));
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
      app.matchScene.setShotGhost(!app.matchScene.shotGhostOn);
    },
  }));

  // Boot into live 3D Setup Preview immediately
  app.setupPreview.refreshMaps(null);
  app.setupPreview.refreshLibraryFor('setup');
  app.setupPreview.build(setupOverlay.getPreviewParams());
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
    if (playerControls.isPointerLocked()) {
      playerControls.noteLocked();
      // The lock arrives late: free look may have been switched off again meanwhile
      if (appMode !== 'editor' && !hybridCamera.freeLook) playerControls.exitPointerLockSafe();
    } else {
      playerControls.setFreeLook(false); // Esc, or the window lost focus
      app.editor.pointerLockLost();
    }
  });

  diorama.canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  diorama.canvas.addEventListener('pointerenter', () => {
    app.pointer.over = true;
  });

  diorama.canvas.addEventListener('pointerleave', () => {
    app.pointer.over = false;
    if (appMode === 'editor') app.editor.pointerLeave();
  });

  diorama.canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    app.pointer.over = true;
    app.pointer.at = { x: e.clientX, y: e.clientY };

    if (appMode === 'editor' && app.editor.session) {
      app.editor.pointerDown(e);
      return;
    }

    const view = session?.view ?? null;
    if (!session || !view || paused || endOverlay.isOpen()) return;

    // Right-click while charging cancels charge safely
    if (e.button === 2 && view.isCharging && playerControls.isHumanControlling()) {
      playerControls.cancelCharge();
    }
    if (hybridCamera.freeLook) return; // no pointer to click with

    // a second finger (a pinch) is not a tap, and neither is the drag it joins
    if (e.pointerType === 'touch' && app.drag.active) {
      app.drag.totalDist = Infinity;
      return;
    }

    app.drag.active = true;
    app.drag.pointerId = e.pointerId;
    app.drag.button = e.button;
    app.drag.startX = e.clientX;
    app.drag.startY = e.clientY;
    app.drag.lastX = e.clientX;
    app.drag.lastY = e.clientY;
    app.drag.totalDist = 0;
    app.drag.shift = e.shiftKey;
    app.placement.hoverAt(e.clientX, e.clientY);
  });

  window.addEventListener('pointermove', (e) => {
    app.pointer.at = { x: e.clientX, y: e.clientY };
    playerControls.resumePointing();
    if (appMode !== 'editor') app.pointer.over = e.target === diorama.canvas;

    if (appMode === 'editor' && app.editor.session) {
      app.editor.pointerMove(e);
      return;
    }

    const view = session?.view ?? null;
    if (!session || !view || paused || endOverlay.isOpen()) return;

    if (hybridCamera.freeLook) {
      const { dx, dy } = playerControls.lookDelta(e);
      hybridCamera.look(dx, dy);
      return;
    }

    app.placement.hoverAt(e.clientX, e.clientY);

    const placementMode = app.placement.mode();

    if (!app.drag.active || (app.drag.pointerId !== -1 && e.pointerId !== app.drag.pointerId)) {
      return;
    }

    const dx = e.clientX - app.drag.lastX;
    const dy = e.clientY - app.drag.lastY;
    app.drag.lastX = e.clientX;
    app.drag.lastY = e.clientY;
    app.drag.totalDist += Math.hypot(dx, dy);

    const sideAimDrag =
      hybridCamera.mode === 'side' &&
      placementMode === null &&
      !playerControls.isAwaitingPick() &&
      app.placement.fort === null &&
      !app.drag.shift &&
      !e.shiftKey &&
      app.drag.button === 2;
    if (hybridCamera.mode === 'behind' || hybridCamera.mode === 'fps' || sideAimDrag) {
      // Behind-the-Ball & FPS Aim: Left-drag or Right-drag directly steers aim yaw & pitch (no Pointer Lock)
      if ((app.drag.button === 0 || app.drag.button === 2) && playerControls.isHumanControlling()) {
        playerControls.look(dx, dy);
      }
      return;
    }

    // Tabletop and Side View. While a spot is being picked a drag this short is still a click
    const picking = app.placement.fort !== null || playerControls.isAwaitingPick();
    const clickPx = e.pointerType === 'touch' ? PLACEMENT_TAP_DRAG_PX : PLACEMENT_CLICK_DRAG_PX;
    if (picking && app.drag.button === 0 && app.drag.totalDist <= clickPx) return;
    const shift = app.drag.shift || e.shiftKey;
    if (dragAction(hybridCamera.mode, app.drag.button, shift, picking) === 'orbit') {
      hybridCamera.orbit(dx, dy);
    } else {
      hybridCamera.pan(dx, dy);
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (appMode === 'editor' && app.editor.session) {
      app.editor.pointerUp(e);
      return;
    }

    if (!app.drag.active || (app.drag.pointerId !== -1 && e.pointerId !== app.drag.pointerId)) {
      return;
    }

    const wasShortLeftClick =
      app.drag.button === 0 &&
      !app.drag.shift &&
      app.drag.totalDist <= (e.pointerType === 'touch' ? PLACEMENT_TAP_DRAG_PX : PLACEMENT_CLICK_DRAG_PX);
    // a lifted finger is nowhere: left set, a tap near the edge would scroll the view for ever
    if (e.pointerType === 'touch') app.pointer.over = false;

    app.drag.active = false;
    app.drag.pointerId = -1;
    app.drag.button = -1;

    if (wasShortLeftClick) app.placement.click(e.clientX, e.clientY);
  });

  window.addEventListener('pointercancel', () => {
    if (appMode === 'editor') app.editor.pointerCancel();
    app.drag.active = false;
    app.drag.pointerId = -1;
    app.drag.button = -1;
  });

  diorama.canvas.addEventListener(
    'wheel',
    (e) => {
      const canZoomMatch =
        appMode === 'match' && session !== null && !paused && !endOverlay.isOpen();
      const canZoomEditor = appMode === 'editor' && app.editor.session !== null;
      if (!canZoomMatch && !canZoomEditor) return;
      e.preventDefault();

      if (canZoomEditor) {
        app.editor.wheel(e);
        return;
      }
      const lineMult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const rawDelta = e.deltaY * lineMult;
      // Trackpad pinch emits ctrlKey=true with finer deltas; mouse wheel & 2-finger scroll use standard scale
      const zoomScale = e.ctrlKey ? 0.28 : 0.06;
      const wheel = clamp(rawDelta * zoomScale, -16, 16);
      playerControls.wheel(wheel);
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
    if (appMode === 'editor' && app.editor.session) {
      app.editor.keyDown(e);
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
        playerControls.setFreeLook(false);
      } else if (app.placement.fort !== null) {
        app.placement.clearFort();
      } else if (matchHud.closePhrases()) {
        // the list is shut: nothing else
      } else if (matchHud.isFortBuildTrayOpen()) {
        matchHud.closeFortBuildTray();
      } else if (matchHud.isArsenalDrawerOpen()) {
        matchHud.closeArsenalDrawer();
      } else if (view.isCharging && playerControls.isHumanControlling()) {
        playerControls.cancelCharge();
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

    playerControls.keyDown(e);
  });

  window.addEventListener('keyup', (e) => {
    playerControls.keyUp(e);
    app.editor.keyUp(e);
  });

  window.addEventListener('blur', () => {
    app.editor.blur();
    playerControls.blur();
  });

  /** What the game controller's buttons mean right now, and whether the touch buttons show. */
  const padMode = (): PadMode | null => {
    // no editing by controller, but its buttons can be reached, so it is possible to get out
    if (appMode === 'editor') return 'menu';
    const view = session?.view ?? null;
    if (appMode !== 'match' || !view || paused || endOverlay.isOpen() || view.phase === 'MATCH_OVER') return 'menu';
    if (matchHud.isArsenalDrawerOpen()) return 'menu';
    return playerControls.isAwaitingPick() || app.placement.fort !== null ? 'pick' : 'play';
  };
  const pollGamepad = connectGamepad(
    diorama.canvas,
    padMode,
    () => Boolean(session?.view.isCharging) && playerControls.isHumanControlling(),
    () => {
      const view = session?.view;
      if (!session || !view || !playerControls.isHumanActing() || view.activeTool !== null || !view.homingTarget) return false;
      if (view.selectedWeapon !== 'homing' && view.selectedWeapon !== 'falcon') return false;
      session.clearHomingTarget();
      return true;
    },
    playerControls.skipOwnTurn,
  );

  // Phones and tablets: a coarse pointer, or the first real touch on a hybrid screen
  const touchControls = new TouchControls(appRoot, {
    key: (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true })),
    cancelShot: () => {
      if (!session?.view.isCharging || !playerControls.isHumanControlling()) return false;
      playerControls.cancelCharge();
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
          const speed = fastForwardFactor(view, playerControls.held.has('Space'));
          simAccumulator = Math.min(simAccumulator + frameDt * speed, MAX_ACCUMULATOR * speed);

          while (simAccumulator >= FIXED_DT) {
            simAccumulator -= FIXED_DT;

            const controlling =
              view.isLocalPlayerControllingTurn() &&
              (view.phase === 'ACTING' || view.phase === 'RETREAT');
            const humanInput = controlling ? playerControls.buildInput(activeSession, FIXED_DT) : null;
            if (!controlling) playerControls.drop(view);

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

            app.matchScene.handleEvents(events);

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
        const canControl = playerControls.isHumanControlling();
        const humanInput = canControl ? playerControls.buildInput(activeSession, frameDt) : null;
        if (!canControl) {
          playerControls.dropOnlineHold();
          playerControls.drop(view);
        }
        const events = activeSession.step(frameDt, humanInput);
        app.matchScene.handleEvents(events);
      }

      playerControls.perFrame(activeSession.view, frameDt);

      app.matchScene.draw(view, frameDt, paused && activeSession.mode === 'local');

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
    } else if (appMode === 'editor' && app.editor.session !== null) {
      drawEditorFrame(app, frameDt);
    } else {
      // Live 3D Setup Preview turntable
      diorama.fogTexture.setCutaway(false);
      hybridCamera.update(diorama.camera, null, app.setupPreview.grid, frameDt);
    }

    diorama.fitSideFog(); // Side View: haze and near/far planes from the camera's distance to the strip
    diorama.update(elapsedTime, frameDt);
    diorama.render();
    renderInterp.restore();
  };

  requestAnimationFrame(frame);
}

bootstrap();
