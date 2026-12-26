// The online side: the server connection, the lobby room on screen, and getting into a room.
import { NetworkClient, type ConnectionState } from '../net/NetworkClient';
import { isValidRoomCode, type RoomStatePayload } from '../net/Protocol';
import { mapSizeError } from '../sim/editor/CustomMapFormat';
import { registerCustomNations } from '../sim/game/Roster';
import type { LoserSoundId, VictorySoundId } from '../sim/game/Types';
import { countryMapKey, resolveCountryMap } from '../sim/voxel/CountryShapes';
import { saveShowOthersMedia } from '../storage/MediaPrefs';
import type { LobbyOverlayCallbacks } from '../ui/LobbyOverlay';
import { lobbyPreviewKey } from '../ui/lobbyPreview';
import type { MatchHudNetStatus } from '../ui/MatchHud';
import { createTurnAlert } from '../ui/turnAlert';
import type { App } from './App';
import { stampPreviewFortsOnClone } from './SetupPreview';

export type OnlineLobby = ReturnType<typeof createOnlineLobby>;

export function createOnlineLobby(app: App) {
  let lastLobbyPreviewKey: string | null = null;
  let lobbyCustomMapPreviewId: string | null = null;
  let lobbyRoomActive = false;
  let suppressLobbyDisconnectNotice = false;
  let silentAutoRejoinInFlight = false;
  /** What the player last tried to join, so a running match can be watched instead. */
  let lastJoin: { roomCode: string; playerName: string } | null = null;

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
  const alertTurn = createTurnAlert(document, () => app.sound.playTurnAlert());

  const client: NetworkClient = new NetworkClient({
    onSessionAssigned: (msg) => {
      silentAutoRejoinInFlight = false;
      clearJoinParamFromUrl();
      app.setupOverlay.setRejoinRoomCode(msg.roomCode);
      if (app.modes.mode === 'lobby') {
        app.lobbyOverlay.setConnectionStatus('Connected', false);
      }
    },
    onRoomState: (room) => {
      silentAutoRejoinInFlight = false;
      for (const slot of room.teamSlots) registerCustomNations(slot.customNations ?? {});
      app.lobbyOverlay.syncRoomState(room, client.getLocalPlayerId());
      app.setupOverlay.setRejoinRoomCode(client.getLastSeat()?.roomCode ?? null);

      if (app.modes.mode === 'match' && app.modes.session?.mode === 'online') {
        if (room.status === 'LOBBY') {
          app.modes.backToLobby(room);
        } else {
          app.modes.refreshMatchOver();
        }
        return;
      }

      if (app.modes.mode === 'setup' && room.status === 'LOBBY') {
        app.modes.toLobby(null, room);
        return;
      }

      if (app.modes.mode === 'lobby') {
        lobbyRoomActive = true;
        syncPreview(room);
      }
    },
    onMatchInit: (init) => {
      silentAutoRejoinInFlight = false;
      clearJoinParamFromUrl();
      app.modes.startOnline(init);
    },
    onMatchTick: (msg) => {
      const onlineRemoteView = app.modes.onlineRemoteView;
      if (app.modes.mode !== 'match' || !onlineRemoteView || app.modes.session?.mode !== 'online') return;
      onlineRemoteView.applyTick(msg);
      app.diorama.mesher.syncDirtyChunks(onlineRemoteView.grid);
      const drained = onlineRemoteView.drainEvents();
      if (drained.length > 0) {
        app.matchScene.handleEvents(drained);
      }
      app.placement.forceTabletopIfNeeded(onlineRemoteView);
      // Only server messages reach a hidden tab: the frame loop stops there.
      alertTurn(onlineRemoteView.phase === 'ACTING' && onlineRemoteView.isLocalPlayerControllingTurn());
    },
    onNotice: (text, level) => {
      if (app.modes.mode === 'match') {
        app.banner.showFor(text, level === 'warn');
      } else if (app.modes.mode === 'lobby') {
        app.lobbyOverlay.setConnectionStatus(text, level === 'warn');
      }
    },
    onError: (code, message) => {
      app.lobbyOverlay.dropPendingRoster();
      app.setupOverlay.setRejoinRoomCode(client.getLastSeat()?.roomCode ?? null);

      if (silentAutoRejoinInFlight) {
        silentAutoRejoinInFlight = false;
        // A version mismatch falls through to the terminal block so the player sees the reload message
        if (code !== 'VERSION_MISMATCH') {
          client.disconnect(true);
          return;
        }
      }

      // The results stay up when the room is gone; the banner says that the connection is too
      if (
        app.modes.mode === 'match' &&
        app.modes.matchOverShown &&
        (code === 'INVALID_TOKEN' || code === 'ROOM_NOT_FOUND' || code === 'VERSION_MISMATCH')
      ) {
        return;
      }

      const isTerminalExitError =
        code === 'KICKED' ||
        code === 'ROOM_CLOSED' ||
        code === 'VERSION_MISMATCH' ||
        (app.modes.mode === 'match' &&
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
          client.disconnect(true);
        } finally {
          suppressLobbyDisconnectNotice = false;
        }
        app.lobbyOverlay.syncRoomState(null, null);
        if (app.modes.mode === 'match' || code === 'VERSION_MISMATCH') {
          app.modes.toLobby(null, null);
        }
        app.lobbyOverlay.setConnectionStatus(message, true, code === 'VERSION_MISMATCH');
        return;
      }

      const join = lastJoin;
      const seat = client.getLastSeat();
      if (app.modes.mode === 'lobby' && code === 'MATCH_IN_PROGRESS' && join && seat?.roomCode === join.roomCode) {
        // This browser already plays in that match: a closed tab left the seat behind
        const { roomCode, playerName, reconnectToken } = seat;
        client.send({ type: 'join_room', roomCode, playerName, reconnectToken });
      } else if (app.modes.mode === 'lobby' && code === 'MATCH_IN_PROGRESS' && join) {
        app.lobbyOverlay.offerWatch(message, () => client.send({ type: 'join_room', ...join, watch: true }));
      } else if (app.modes.mode === 'lobby') {
        app.lobbyOverlay.setConnectionStatus(message, true);
      } else if (app.modes.mode === 'match') {
        app.banner.showFor(message, true);
      }
    },
    onConnectionStateChange: (state: ConnectionState) => {
      if (state === 'reconnecting' || state === 'disconnected') app.lobbyOverlay.dropPendingRoster();
      if (app.modes.mode === 'match' && app.modes.session?.mode === 'online') {
        if (state === 'reconnecting') {
          app.banner.hold('Connection lost — reconnecting...', true);
        } else if (state === 'connected') {
          if (app.banner.text === 'Connection lost — reconnecting...') {
            app.banner.clear();
          }
        } else if (state === 'disconnected') {
          app.banner.hold('Disconnected from server', true);
        }
      } else if (app.modes.mode === 'lobby') {
        if (state === 'connecting') {
          app.lobbyOverlay.setConnectionStatus('Connecting...', false);
        } else if (state === 'reconnecting') {
          app.lobbyOverlay.setConnectionStatus('Reconnecting...', true);
        } else if (state === 'connected') {
          app.lobbyOverlay.setConnectionStatus('Connected', false);
        } else if (state === 'disconnected') {
          if (!suppressLobbyDisconnectNotice && lobbyRoomActive) {
            lobbyRoomActive = false;
            lobbyCustomMapPreviewId = null;
            lastLobbyPreviewKey = null;
            app.lobbyOverlay.syncRoomState(null, null);
            app.lobbyOverlay.setConnectionStatus('Disconnected from server', true);
          }
        }
      }
    },
  });

  const isHost = (): boolean => {
    const room = client.getRoomState();
    const localId = client.getLocalPlayerId();
    return Boolean(room && localId && room.hostPlayerId === localId);
  };

  const netStatus = (): MatchHudNetStatus | null => {
    if (app.modes.session?.mode !== 'online') return null;
    const roomCode = client.getRoomCode() ?? '------';
    const connState = client.getConnectionState();
    const isReconnecting = connState === 'reconnecting';
    const teamControllers: (string | null)[] = [];
    for (const player of client.getRoomState()?.players ?? []) {
      if (player.connected && player.teamIndex !== null) {
        teamControllers[player.teamIndex] = player.name;
      }
    }
    return {
      roomCode,
      pingMs: client.getPingMs(),
      bannerText: isReconnecting ? 'Connection lost — reconnecting...' : app.banner.text,
      bannerWarn: isReconnecting ? true : app.banner.warn,
      teamControllers,
      watching: app.modes.onlineLocalTeamIndex === -1,
      watchers: (client.getRoomState()?.players ?? []).filter((p) => p.watching).map((p) => p.name),
    };
  };

  const cancelRejoin = (): void => {
    if (!silentAutoRejoinInFlight) return;
    silentAutoRejoinInFlight = false;
    client.disconnect(true);
  };

  const syncPreview = (room: RoomStatePayload): void => {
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
      const loaded = app.mapLibrary.loadMap(lobbyCustomMapPreviewId);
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
        app.diorama.mesher.setBiome(loaded.map.biome);
        lobbyPreviewGrid.markAllDirty();
        app.diorama.mesher.syncDirtyChunks(lobbyPreviewGrid);
        app.diorama.setWaterLevel(loaded.map.waterLevel, true);
        app.diorama.fogTexture.setEnabled(false);
        app.diorama.fogTexture.setCutaway(false);
        app.diorama.fogTexture.resetImmediate(null);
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

  const connect = (
    serverUrl: string | undefined,
    onConnected: () => void,
    opts?: { silent?: boolean; connectingText?: string },
  ): void => {
    if (!opts?.silent) {
      app.lobbyOverlay.setConnectionStatus(opts?.connectingText ?? 'Connecting...', false);
    }
    void client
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

  const callbacks: LobbyOverlayCallbacks = {
    onReload: () => location.reload(),
    onCreateRoom: (playerName, serverUrl) => {
      app.sound.unlock();
      silentAutoRejoinInFlight = false;
      connect(
        serverUrl,
        () => {
          client.send({ type: 'create_room', playerName });
        },
        { connectingText: 'Connecting to server...' },
      );
    },
    onJoinRoom: (roomCode, playerName, serverUrl) => {
      app.sound.unlock();
      silentAutoRejoinInFlight = false;
      lastJoin = { roomCode, playerName };
      connect(
        serverUrl,
        () => {
          client.send({ type: 'join_room', roomCode, playerName });
        },
        { connectingText: `Joining room ${roomCode}...` },
      );
    },
    onLeaveRoom: () => {
      lobbyRoomActive = false;
      suppressLobbyDisconnectNotice = true;
      try {
        client.send({ type: 'leave_room' });
        client.disconnect(true);
        client.clearSavedSession();
      } finally {
        suppressLobbyDisconnectNotice = false;
      }
      app.setupOverlay.setRejoinRoomCode(null);
      lobbyCustomMapPreviewId = null;
      lastLobbyPreviewKey = null;
      app.lobbyOverlay.syncRoomState(null, null);
      app.lobbyOverlay.setConnectionStatus('', false);
    },
    onUpdateConfig: (patch) => {
      client.send({ type: 'update_room_config', ...patch });
    },
    onSelectCustomMap: (mapId) => {
      if (mapId === null) {
        lobbyCustomMapPreviewId = null;
        client.send({ type: 'set_custom_map', mapJson: null });
        return;
      }
      const loaded = app.mapLibrary.loadMap(mapId);
      if (!loaded.ok) {
        app.lobbyOverlay.setConnectionStatus(loaded.error, true);
        return;
      }
      lobbyCustomMapPreviewId = loaded.map.id;
      const mapJson = app.mapLibrary.exportMapJson(loaded.map);
      // Too big for the socket too: sending it would drop the connection.
      const tooLarge = mapSizeError(mapJson);
      if (tooLarge) {
        app.lobbyOverlay.setConnectionStatus(tooLarge, true);
        return;
      }
      client.send({ type: 'set_custom_map', mapJson });
    },
    onImportCustomMapFile: async (rawJson) => {
      const imported = await app.mapLibrary.importMapJson(rawJson);
      if (!imported.ok) {
        app.lobbyOverlay.setConnectionStatus(imported.error, true);
        return;
      }
      const maps = app.mapLibrary.listMaps();
      app.setupOverlay.setCustomMaps(maps, app.mapChoice.selectedId);
      app.lobbyOverlay.setCustomMaps(maps);
      if (app.modes.mode !== 'lobby' || !client.isConnected()) return;
      const loaded = app.mapLibrary.loadMap(imported.meta.id);
      if (loaded.ok) {
        lobbyCustomMapPreviewId = loaded.map.id;
        client.send({
          type: 'set_custom_map',
          mapJson: app.mapLibrary.exportMapJson(loaded.map),
        });
        app.lobbyOverlay.setConnectionStatus(`Uploaded "${imported.meta.name}"`, false);
      }
    },
    onSelectTeam: (teamIndex) => {
      client.send({ type: 'select_team', teamIndex });
    },
    onUpdateTeamRoster: (patch) => client.send({ type: 'update_team_roster', ...patch }),
    onLoadLibraryTeam: (teamId) => {
      client.send({ type: 'load_library_team', teamId });
    },
    teamLibraryItems: () => app.teamLibrary.list(),
    onAddLibraryCountry: (countryId) => {
      client.send({ type: 'add_library_country', countryId });
    },
    countryLibraryItems: () => app.countryLibrary.list(),
    onShowOthersMediaChange: (show) => {
      saveShowOthersMedia(show);
      app.lobbyOverlay.setShowOthersMedia(show);
    },
    onPreviewTeamSound: (kind, id, clipUrl) => {
      app.sound.unlock();
      if (clipUrl) app.sound.previewClip(clipUrl);
      else if (kind === 'victory') app.sound.playVictorySound(id as VictorySoundId);
      else app.sound.playLoserSound(id as LoserSoundId);
    },
    onSetReady: (ready) => {
      app.sound.unlock();
      client.send({ type: 'set_ready', ready });
    },
    onKickPlayer: (playerId) => {
      client.send({ type: 'kick_player', playerId });
    },
    onStartMatch: () => {
      app.sound.unlock();
      client.send({ type: 'start_match' });
    },
    onBackToSetup: () => {
      lobbyRoomActive = false;
      suppressLobbyDisconnectNotice = true;
      try {
        if (client.getRoomState() !== null) {
          client.send({ type: 'leave_room' });
        }
        client.disconnect(true);
      } finally {
        suppressLobbyDisconnectNotice = false;
      }
      lobbyCustomMapPreviewId = null;
      app.lobbyOverlay.syncRoomState(null, null);
      app.lobbyOverlay.hide();
      app.modes.toSetup();
    },
  };

  /** The setup screen's Rejoin button: back to the seat this browser last held. */
  const rejoin = (): void => {
    app.sound.unlock();
    const saved = client.getLastSeat();
    if (!saved) {
      app.setupOverlay.setRejoinRoomCode(null);
      return;
    }
    app.modes.toLobby();
    connect(
      saved.serverUrl,
      () => {
        client.send({
          type: 'join_room',
          roomCode: saved.roomCode,
          playerName: saved.playerName,
          reconnectToken: saved.reconnectToken,
        });
      },
      { connectingText: `Rejoining room ${saved.roomCode}...` },
    );
  };

  /** Back to Setup from an online match: gives up the seat. */
  const leaveMatchRoom = (): void => {
    client.send({ type: 'leave_room' });
    client.disconnect(true);
    client.clearSavedSession();
    lobbyCustomMapPreviewId = null;
    app.lobbyOverlay.syncRoomState(null, null);
    app.lobbyOverlay.hide();
    app.setupOverlay.setRejoinRoomCode(null);
  };

  /** The host takes everyone from the end screen back to the lobby. */
  const rematch = (): void => {
    if (app.modes.session?.mode === 'online' && isHost()) {
      client.send({ type: 'rematch' });
    }
  };

  const sendPhrase = (index: number): void => {
    if (app.modes.session?.mode === 'online') client.send({ type: 'action', kind: 'phrase', index });
  };

  /** At start-up: rejoins the match this tab was in, or opens the lobby for a `?join=` link. */
  const joinFromUrl = (): void => {
    const savedSession = client.getSavedSession();
    app.setupOverlay.setRejoinRoomCode(client.getLastSeat()?.roomCode ?? null);

    const joinParamRaw = new URLSearchParams(window.location.search).get('join');
    const parsedJoinCode = joinParamRaw ? joinParamRaw.trim().toUpperCase() : null;
    const joinParamCode =
      parsedJoinCode && isValidRoomCode(parsedJoinCode) ? parsedJoinCode : null;

    if (savedSession !== null && (!joinParamCode || savedSession.roomCode === joinParamCode)) {
      silentAutoRejoinInFlight = true;
      connect(
        savedSession.serverUrl,
        () => {
          client.send({
            type: 'join_room',
            roomCode: savedSession.roomCode,
            playerName: savedSession.playerName,
            reconnectToken: savedSession.reconnectToken,
          });
        },
        { silent: true },
      );
    } else if (joinParamCode) {
      app.modes.toLobby(joinParamCode);
    }
  };

  return {
    client,
    callbacks,
    connect,
    syncPreview,
    netStatus,
    isHost,
    cancelRejoin,
    joinFromUrl,
    rejoin,
    leaveMatchRoom,
    rematch,
    sendPhrase,
    /** The room's board is drawn again the next time it is asked for. */
    forgetPreview: (): void => {
      lastLobbyPreviewKey = null;
    },
    /** Whether losing the connection now means losing a room on screen. */
    setRoomActive: (active: boolean): void => {
      lobbyRoomActive = active;
    },
  };
}
