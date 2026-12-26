// Which screen is up (setup, lobby, editor, match), the match being played, and the ways between them.
import { LocalMatchSession, OnlineMatchSession, type ActiveMatchSession } from '../net/MatchSession';
import type { RoomStatePayload, ServerMessage } from '../net/Protocol';
import { RemoteMatchView } from '../net/RemoteMatchView';
import { assetUrl } from '../net/TeamLibraryFormat';
import { soundFileUrl } from '../audio/SoundEngine';
import { EditorSession } from '../sim/editor/EditorSession';
import { MatchEngine } from '../sim/game/MatchEngine';
import { practiceConfig } from '../sim/game/Practice';
import { registerCustomNations, setHiddenCustomFlags } from '../sim/game/Roster';
import { FIXED_DT, seaOf, type MapSizeId, type MatchConfig, type MatchView, type TeamConfig } from '../sim/game/Types';
import { countryMapKey, resolveCountryMap } from '../sim/voxel/CountryShapes';
import { generateIsland } from '../sim/voxel/IslandGenerator';
import { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { mapFitsMode } from '../storage/CustomMapStore';
import { loadShowOthersMedia } from '../storage/MediaPrefs';
import { loadPracticeSeed, savePracticeSeed } from '../storage/PracticeSeed';
import { playedTeams, recordFinishedMatch } from '../storage/SkinProgress';
import { fastForwardFactor } from '../ui/fastForward';
import { inferBoardSize } from '../ui/lobbyPreview';
import type { PreviewParams } from '../ui/SetupOverlay';
import { visibleCustomNations, visibleMedia } from '../ui/teamMedia';
import type { App, AppMode } from './App';
import { cloneFortSlotDefs, generateRandomSeed } from './MapChoice';

const MAX_ACCUMULATOR = FIXED_DT * 6;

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

export type Modes = ReturnType<typeof createModes>;

export function createModes(app: App) {
  let mode: AppMode = 'setup';
  let returnToEditorAfterMatch = false;

  let session: ActiveMatchSession | null = null;
  let onlineRemoteView: RemoteMatchView | null = null;
  let lastMatchConfig: MatchConfig | null = null;
  let wasCpuThinking = false;
  let paused = false;
  let matchOverShown = false;
  let newSkins: string[] = []; // unlocked by the match on the end screen
  let simAccumulator = 0;

  /** What every way out of a match clears. */
  const leaveMatch = (): void => {
    app.sound.updateChargeHum(false, 0);
    app.matchScene.clear();
    app.effects.clear();
    app.fortRenderer.clear();
    app.speechBubbles.clear();
    app.radarOverlay.clear();
    app.endOverlay.hide();
    app.matchHud.hide();
    app.controls.reset();

    clearMatchSession();
    app.banner.clear();
    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    simAccumulator = 0;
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
      online ? { room: app.lobby.client.getRoomCode() } : {},
    );
  };

  const clearMatchSession = (): void => {
    countForSkins(); // an online match can end in a hidden tab, which never drew its end screen
    session?.dispose();
    session = null;
    onlineRemoteView = null;
    app.shotGhost.reset(); // or its dots hang over the title screen
    app.practicePanel.hide();
  };

  const startRange = (seed: string | undefined, mode: 'classic' | 'side'): void => {
    app.setupPreview.markDirty(); // the last range may be full of craters
    startMatch(practiceConfig(seed ?? loadPracticeSeed(), mode));
  };

  /** A match started from the Level Editor, whose map is still open behind it. */
  const inTestMatch = (): boolean =>
    returnToEditorAfterMatch && app.editor.session !== null && session !== null && session.mode !== 'online';

  const pause = (): void => {
    const view = session?.view ?? null;
    if (!session || !view || view.phase === 'MATCH_OVER' || app.endOverlay.isOpen()) return;
    paused = true;
    app.placement.clearFort();
    app.matchHud.closeFortBuildTray();
    app.matchHud.closeArsenalDrawer();
    app.controls.reset();
    app.sound.updateChargeHum(false, 0);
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
    app.endOverlay.showPause(app.sound.getVolume(), app.sound.isMuted(), isCustomMap, {
      isOnline,
      shotGhost: app.matchScene.shotGhostOn,
      testMatch: inTestMatch(),
    });
  };

  const resume = (): void => {
    if (!session) return;
    paused = false;
    simAccumulator = 0;
    app.endOverlay.hide();
  };

  const toLobby = (
    prefillJoinCode?: string | null,
    activeRoom: RoomStatePayload | null = null,
  ): void => {
    app.lobby.cancelRejoin();
    app.editor.session?.commitStroke();
    app.editor.leave();
    leaveMatch();
    app.setupOverlay.hide();

    mode = 'lobby';
    app.lobby.forgetPreview();
    app.camera.setSetupPreview(true);
    app.lobbyOverlay.setCustomMaps(app.mapLibrary.listMaps());
    app.setupPreview.refreshLibraryFor('lobby');
    const currentRoom = activeRoom && app.lobby.client.isConnected() ? activeRoom : null;
    app.lobby.setRoomActive(currentRoom !== null);
    app.lobbyOverlay.syncRoomState(
      currentRoom,
      currentRoom ? app.lobby.client.getLocalPlayerId() : null,
    );
    if (currentRoom === null) {
      app.lobbyOverlay.setConnectionStatus('', false);
    } else {
      app.lobbyOverlay.setConnectionStatus('Connected', false);
      app.lobby.syncPreview(currentRoom);
    }
    app.lobbyOverlay.show(prefillJoinCode);
  };

  const backToLobby = (room: RoomStatePayload): void => {
    leaveMatch();
    app.setupOverlay.hide();

    mode = 'lobby';
    app.lobby.setRoomActive(true);
    app.lobby.forgetPreview();
    app.setupPreview.markDirty();
    app.camera.setSetupPreview(true);
    app.lobbyOverlay.setCustomMaps(app.mapLibrary.listMaps());
    app.setupPreview.refreshLibraryFor('lobby');
    app.lobbyOverlay.syncRoomState(room, app.lobby.client.getLocalPlayerId());
    app.lobbyOverlay.setConnectionStatus('Connected', false);
    app.lobbyOverlay.show();
    app.lobby.syncPreview(room);
  };

  const toEditor = (
    fromCustomMapId?: string | null,
    initialToast?: { msg: string; isError?: boolean },
  ): void => {
    const offered = app.editorFiles.offerDraft(fromCustomMapId, (resumed) =>
      resumed ? toEditor() : toEditor(fromCustomMapId, initialToast),
    );
    if (offered) return;
    app.lobby.cancelRejoin();
    leaveMatch();
    app.setupOverlay.hide();
    app.lobbyOverlay.hide();
    app.lobby.setRoomActive(false);

    returnToEditorAfterMatch = false;
    mode = 'editor';
    app.editor.enter(fromCustomMapId, initialToast);
  };

  const initMatchPresentation = (activeSession: ActiveMatchSession): void => {
    const view = activeSession.view;

    app.sound.updateChargeHum(false, 0);
    app.matchScene.clear();
    app.effects.clear();
    app.fortRenderer.clear();
    app.speechBubbles.clear();
    app.radarOverlay.clear();
    app.endOverlay.hide();
    app.setupOverlay.hide();
    app.lobbyOverlay.hide();
    app.controls.reset();

    paused = false;
    matchOverShown = false;
    wasCpuThinking = false;
    app.placement.resetForMatch();
    simAccumulator = 0;
    app.renderInterp.reset();

    app.diorama.fogTexture.setCutaway(false);
    app.matchHud.closeArsenalDrawer();
    app.matchHud.closeFortBuildTray();
    app.matchHud.resetForNewMatch();

    // Drain initial turn-start event cleanly
    const initialEvents = activeSession.drainEvents?.() ?? [];
    if (initialEvents.length > 0) {
      app.matchScene.handleEvents(initialEvents);
    }

    const viewerTeam = view.getViewerTeamIndex();
    app.matchScene.noteViewerTeam(viewerTeam);
    app.diorama.fogTexture.setEnabled(viewerTeam !== null);
    app.diorama.fogTexture.setTerrainOutline(view.forts === null);
    app.diorama.fogTexture.resetImmediate(viewerTeam !== null ? view.fog.getGrid(viewerTeam) : null);

    app.camera.setSetupPreview(false);
    app.camera.setMode('tabletop');
    app.camera.resetOrbit();
    if (view.grid.strip) {
      // Side View offers only the side camera (until the next board)
      app.camera.setSideBoard(view.grid.sizeX, view.grid.sizeY, view.grid.planeZ);
    }
    const active = view.getActiveUnit();
    if (active && view.fog.isUnitVisibleToTeam(viewerTeam, active)) {
      app.camera.recenter(active.pos);
    } else {
      const fallbackTeam = viewerTeam ?? view.getLocalTeamIndex();
      const ownUnit =
        fallbackTeam !== null
          ? view.units.find((u) => u.alive && u.teamIndex === fallbackTeam)
          : view.units.find((u) => u.alive);
      if (ownUnit) {
        app.camera.recenter(ownUnit.pos);
      }
    }

    app.diorama.setWaterLevel(view.waterLevel, true);
    app.matchScene.syncUnits(app.elapsedTime(), 1.0, false, viewerTeam);
    app.effects.syncEntities(view, app.elapsedTime(), false, viewerTeam);
    app.fortRenderer.sync(view, app.elapsedTime(), viewerTeam, null);
    app.shotGhost.reset();

    app.matchHud.show(inTestMatch());
    app.matchHud.update(
      view,
      app.camera.mode,
      app.sound.isMuted(),
      false,
      null,
      app.placement.getCurrentBridgeShape(),
      app.lobby.netStatus(),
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
    app.sound.preloadClips(urls);
  };

  const startPracticeControls = (config: MatchConfig): void => {
    if (!config.practice || !(session instanceof LocalMatchSession)) return;
    savePracticeSeed(config.seed); // the ground you come back to, however you got to it
    session.engine.setPracticeWind(app.practicePanel.wind.fraction, app.practicePanel.wind.angle);
    app.practicePanel.show(config.gameMode === 'side');
  };

  const startMatch = (config: MatchConfig, customGrid?: VoxelGrid): void => {
    app.lobby.cancelRejoin();
    app.sound.unlock();
    app.editor.leave();
    clearMatchSession();
    app.banner.clear();
    app.lobby.setRoomActive(false);
    mode = 'match';

    const safeConfig = cloneMatchConfig(config);
    lastMatchConfig = safeConfig;
    preloadTeamClips(safeConfig.teams);

    // Board & voxel grid handoff (custom map clone vs Forts arena vs zero-stutter Setup preview reuse)
    const sea = seaOf(safeConfig);
    const preset = app.setupPreview.ensureBoardSize(safeConfig.mapSize, safeConfig.customWaterLevel, safeConfig.gameMode, sea);

    if ((safeConfig.gameMode === 'forts' || safeConfig.gameMode === 'side') && !customGrid) {
      const localEngine = new MatchEngine(safeConfig);
      app.diorama.mesher.setBiome(safeConfig.biome);
      localEngine.grid.markAllDirty();
      app.diorama.mesher.syncDirtyChunks(localEngine.grid);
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
        app.diorama.mesher.setBiome(safeConfig.biome);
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
        app.diorama.mesher.syncDirtyChunks(matchGrid);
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
      app.diorama.mesher.setBiome(safeConfig.biome);
      localEngine.grid.markAllDirty();
      app.diorama.mesher.syncDirtyChunks(localEngine.grid);
    }
    session = new LocalMatchSession(localEngine);
    initMatchPresentation(session);
    startPracticeControls(safeConfig);
  };

  const startOnline = (init: Extract<ServerMessage, { type: 'match_init' }>): void => {
    app.editor.leave();
    clearMatchSession();
    app.banner.clear();
    app.lobby.setRoomActive(false);
    mode = 'match';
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
    session = new OnlineMatchSession(app.lobby.client, remoteView);

    const inferredMapSize: MapSizeId | undefined =
      init.terrain.kind === 'procedural'
        ? (init.config.mapSize ?? init.terrain.mapSize)
        : inferBoardSize(init.config.gameMode, init.terrain.sizeX, init.config.mapSize);
    const baseWater =
      init.config.customWaterLevel ??
      (init.terrain.kind === 'procedural' ? init.terrain.waterLevel : undefined);

    app.setupPreview.ensureBoardSize(inferredMapSize, baseWater, init.config.gameMode, seaOf(init.config));
    app.diorama.mesher.setBiome(init.config.biome);
    remoteView.grid.markAllDirty();
    app.diorama.mesher.syncDirtyChunks(remoteView.grid);

    initMatchPresentation(session);
  };

  const restart = (): void => {
    if (!lastMatchConfig) return;
    if (app.mapChoice.active) {
      startMatch(cloneMatchConfig(lastMatchConfig), app.mapChoice.active.grid.clone());
      return;
    }
    // Mark preview dirty so a clean un-cratered island is regenerated for the same seed
    app.setupPreview.markDirty();
    startMatch(cloneMatchConfig(lastMatchConfig));
  };

  const newIsland = (): void => {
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

  const toSetup = (): void => {
    returnToEditorAfterMatch = false;
    app.editor.session?.commitStroke();
    app.editor.leave();
    leaveMatch();
    app.lobbyOverlay.hide();
    app.lobby.setRoomActive(false);
    app.editor.drop();
    mode = 'setup';

    app.setupOverlay.setRejoinRoomCode(app.lobby.client.getLastSeat()?.roomCode ?? null);
    app.setupPreview.refreshMaps(app.mapChoice.selectedId);
    app.setupPreview.refreshLibraryFor('setup');
    if (app.mapChoice.selectedId !== null) {
      app.setupPreview.loadCustom(app.mapChoice.selectedId);
    } else {
      app.mapChoice.clear();
      app.setupPreview.build(app.setupOverlay.getPreviewParams());
    }
    app.camera.setSetupPreview(true);
    setHiddenCustomFlags([]);
    app.setupOverlay.show();
  };

  /** One frame of the match: the fixed steps offline, the server's picture online. */
  const step = (activeSession: ActiveMatchSession, view: MatchView, frameDt: number): void => {
    if (activeSession.mode === 'local') {
      const simRunning = !paused && !app.endOverlay.isOpen() && view.phase !== 'MATCH_OVER';

      if (simRunning) {
        // Fast-forward takes more of the same fixed steps, so a CPU turn plays out identically.
        const speed = fastForwardFactor(view, app.controls.held.has('Space'));
        simAccumulator = Math.min(simAccumulator + frameDt * speed, MAX_ACCUMULATOR * speed);

        while (simAccumulator >= FIXED_DT) {
          simAccumulator -= FIXED_DT;

          const controlling =
            view.isLocalPlayerControllingTurn() &&
            (view.phase === 'ACTING' || view.phase === 'RETREAT');
          const humanInput = controlling ? app.controls.buildInput(activeSession, FIXED_DT) : null;
          if (!controlling) app.controls.drop(view);

          app.renderInterp.capture(view);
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
              app.speechBubbles.push(view.activeUnitId, '...', activeTeam.color);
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
      app.renderInterp.apply(view, simAccumulator / FIXED_DT);
    } else {
      // Online mode: NEVER freeze interpolation or server event draining when Pause menu is open;
      // only block local player gameplay inputs while paused or overlay is open.
      const canControl = app.controls.isHumanControlling();
      const humanInput = canControl ? app.controls.buildInput(activeSession, frameDt) : null;
      if (!canControl) {
        app.controls.dropOnlineHold();
        app.controls.drop(view);
      }
      const events = activeSession.step(frameDt, humanInput);
      app.matchScene.handleEvents(events);
    }
  };

  /** Puts the end screen up, once, when the match is over. */
  const matchOver = (view: MatchView): void => {
    if (view.phase === 'MATCH_OVER' && !matchOverShown && session) {
      matchOverShown = true;
      app.sound.updateChargeHum(false, 0);
      const isOnline = session.mode === 'online';
      newSkins = countForSkins();
      app.endOverlay.showMatchOver(view, {
        isOnline,
        isHost: isOnline ? app.lobby.isHost() : false,
        unlocked: newSkins,
      });
    }
  };

  /** The end screen on show is drawn again: the room may have a new host. */
  const refreshMatchOver = (): void => {
    if (!session || !matchOverShown || !app.endOverlay.isOpen() || app.endOverlay.isPauseOpen()) return;
    app.endOverlay.showMatchOver(session.view, { isOnline: true, isHost: app.lobby.isHost(), unlocked: newSkins });
  };

  /** Plays the editor's map; leaving that match leads back to the editor. */
  const playtest = (config: MatchConfig, grid: VoxelGrid): void => {
    returnToEditorAfterMatch = true;
    startMatch(config, grid);
  };

  const setPracticeWind = (fraction: number, angle: number): void => {
    if (session instanceof LocalMatchSession) session.engine.setPracticeWind(fraction, angle);
  };

  const resetPractice = (): void => {
    const weapon = session?.view.selectedWeapon;
    restart();
    if (weapon && session instanceof LocalMatchSession) session.engine.selectWeapon(weapon);
  };

  const switchRangeView = (): void =>
    startRange(lastMatchConfig?.seed, lastMatchConfig?.gameMode === 'side' ? 'classic' : 'side');

  const newRangeGround = (): void =>
    startRange(generateRandomSeed(), lastMatchConfig?.gameMode === 'side' ? 'side' : 'classic');

  const previewSetup = (params: PreviewParams): void => {
    if (mode !== 'setup') return;
    app.setupPreview.build(params);
  };

  const startFromSetup = (config: MatchConfig): void => {
    returnToEditorAfterMatch = false;
    setHiddenCustomFlags([]);
    config.customNations = app.countryLibrary.customNationsFor(config.teams.flatMap((t) => t.nations));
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
          toEditor(targetCustomId, {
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
  };

  const selectSetupMap = (mapId: string | null): void => {
    if (mode !== 'setup') return;
    if (mapId === null) {
      app.mapChoice.selectedId = null;
      app.mapChoice.clear();
      app.setupPreview.build(app.setupOverlay.getPreviewParams());
    } else {
      app.setupPreview.loadCustom(mapId);
    }
  };

  const deleteCustomMap = async (mapId: string): Promise<void> => {
    const sessionAtStart = app.editor.session;
    const deleted = await app.mapLibrary.deleteMap(mapId);
    if (!deleted.ok) {
      app.setupOverlay.showCustomMapNotice(deleted.error, true);
      return;
    }
    if (
      mode !== 'editor' &&
      app.editor.session !== null &&
      app.editor.session === sessionAtStart &&
      app.editor.session.mapId === mapId
    ) {
      app.editor.drop();
    }
    const wasSelected = app.mapChoice.selectedId === mapId;
    if (wasSelected) app.mapChoice.selectedId = null;
    if (mode !== 'setup') return;
    if (wasSelected) {
      app.mapChoice.clear();
      app.setupPreview.refreshMaps(null);
      app.setupPreview.build(app.setupOverlay.getPreviewParams());
    } else {
      app.setupPreview.refreshMaps(app.mapChoice.selectedId);
    }
  };

  const importCustomMapFile = async (rawJson: string): Promise<void> => {
    const imported = await app.mapLibrary.importMapJson(rawJson);
    if (!imported.ok) {
      app.setupOverlay.showCustomMapNotice(imported.error, true);
      return;
    }
    const fits = mapFitsMode(imported.meta, app.setupOverlay.getPreviewParams().gameMode);
    if (mode === 'setup') {
      app.setupPreview.refreshMaps(fits ? imported.meta.id : app.mapChoice.selectedId);
      if (fits) app.setupPreview.loadCustom(imported.meta.id);
    }
    const where = imported.meta.view === 'side' ? 'Side View' : 'the 3D modes';
    app.setupOverlay.showCustomMapNotice(
      `Imported "${imported.meta.name}"!${fits ? '' : ` It is listed under ${where}.`}`,
    );
  };

  const leaveFromEnd = (): void => {
    if (session?.mode === 'online') {
      app.lobby.leaveMatchRoom();
    } else if (returnToEditorAfterMatch && app.editor.session !== null) {
      returnToEditorAfterMatch = false;
      toEditor();
      return;
    }
    toSetup();
  };

  const editMap = (): void => {
    returnToEditorAfterMatch = false;
    if (app.editor.session !== null) {
      toEditor();
    } else if (lastMatchConfig?.customMapId) {
      toEditor(lastMatchConfig.customMapId);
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
      toEditor();
    }
  };

  return {
    get mode() {
      return mode;
    },
    get session() {
      return session;
    },
    get paused() {
      return paused;
    },
    get matchOverShown() {
      return matchOverShown;
    },
    get onlineRemoteView() {
      return onlineRemoteView;
    },
    /** Our team in an online match (-1 while watching); undefined offline. */
    get onlineLocalTeamIndex() {
      return onlineRemoteView?.localTeamIndex;
    },
    /** The next CPU turn gets its thinking bubble again. */
    clearCpuThinking: (): void => {
      wasCpuThinking = false;
    },
    inTestMatch,
    toSetup,
    toEditor,
    toLobby,
    backToLobby,
    startMatch,
    startOnline,
    playtest,
    restart,
    newIsland,
    pause,
    resume,
    step,
    matchOver,
    refreshMatchOver,
    // what the setup screen, the end screen and the practice panel ask for
    previewSetup,
    startFromSetup,
    selectSetupMap,
    deleteCustomMap,
    importCustomMapFile,
    leaveFromEnd,
    editMap,
    setPracticeWind,
    resetPractice,
    switchRangeView,
    newRangeGround,
  };
}
