import './style.css';
import { ObjectLibrary } from './storage/ObjectLibrary';
import { connectGamepad, type PadMode } from './ui/gamepad';
import { TouchControls } from './ui/TouchControls';
import { dragAction } from './ui/targetPan';
import { SoundEngine } from './audio/SoundEngine';
import { createCountryPreview } from './render/CountryPreview';
import { DioramaScene } from './render/DioramaScene';
import { EditorRenderer } from './render/EditorRenderer';
import { EffectsRenderer } from './render/EffectsRenderer';
import { FortRenderer } from './render/FortRenderer';
import { GraveField } from './render/GraveField';
import { HybridCamera } from './render/HybridCamera';
import { RenderInterpolator } from './render/RenderInterpolator';
import { type LoserSoundId, type VictorySoundId } from './sim/game/Types';
import { CustomMapStore } from './storage/CustomMapStore';
import { MapLibrary } from './storage/MapLibrary';
import { TeamLibrary } from './storage/TeamLibrary';
import { CountryLibrary } from './storage/CountryLibrary';
import { loadAudio, saveAudio } from './storage/SetupPrefs';
import { prepareClip, recordClip, canRecord } from './audio/ClipPrep';
import { preparePicture } from './ui/PicturePrep';
import { packFromZip, pictureToTile } from './ui/ResourcePack';
import { loadLandPack, saveLandPack, type SavedLandPack } from './storage/LandPackStore';
import { loadPlayerName } from './storage/PlayerName';
import { loadShowOthersMedia } from './storage/MediaPrefs';
import { ShotGhost } from './render/ShotGhost';
import { EditorDraftStore } from './storage/EditorDraftStore';
import { EditorOverlay } from './ui/EditorOverlay';
import { EndOverlay } from './ui/EndOverlay';
import { LobbyOverlay } from './ui/LobbyOverlay';
import { PracticePanel } from './ui/PracticePanel';
import { MatchHud } from './ui/MatchHud';
import { SetupOverlay } from './ui/SetupOverlay';
import { RadarOverlay } from './ui/RadarOverlay';
import { SpeechBubbles } from './ui/SpeechBubbles';
import { clamp } from './sim/core/math';
import {
  type App,
  Pointer,
  isEditableElementFocused,
  PLACEMENT_CLICK_DRAG_PX,
} from './app/App';
import { MapChoice } from './app/MapChoice';
import { createSetupPreview } from './app/SetupPreview';
import { createOnlineLobby } from './app/OnlineLobby';
import { createModes } from './app/Modes';
import { NetBanner } from './app/NetBanner';
import { drawEditorFrame } from './app/EditorFrame';
import { createEditorCallbacks } from './app/EditorCallbacks';
import { createEditorFiles } from './app/EditorFiles';
import { createEditorMode } from './app/EditorMode';
import { createMatchScene } from './app/MatchScene';
import { createPlacement } from './app/Placement';
import { createPlayerControls } from './app/PlayerControls';

const MAX_FRAME_DT = 0.1;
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
  app.speechBubbles = new SpeechBubbles(appRoot);
  app.radarOverlay = new RadarOverlay(appRoot);
  const customMapStore = new CustomMapStore();
  app.mapLibrary = new MapLibrary({
    local: customMapStore,
    savedBy: () => loadPlayerName() ?? 'Commander',
  });

  const teamLibrary = (app.teamLibrary = new TeamLibrary({ savedBy: () => loadPlayerName() ?? 'Commander' }));
  const countryLibrary = (app.countryLibrary = new CountryLibrary({ savedBy: () => loadPlayerName() ?? 'Commander' }));
  const uploadAsset = async (blob: Blob, type: 'image/png' | 'audio/wav'): Promise<string> => {
    const r = await teamLibrary.uploadAsset(blob, type);
    if (!r.ok) throw new Error(r.error);
    return r.id;
  };
  app.draftStore = new EditorDraftStore();
  app.objectLibrary = new ObjectLibrary();

  app.modes = createModes(app);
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

  const renderInterp = (app.renderInterp = new RenderInterpolator());

  // The frame clock
  let elapsedTime = 0;
  app.elapsedTime = () => elapsedTime;
  let lastFrameMs = performance.now();

  app.practicePanel = new PracticePanel(appRoot, {
    onWind: (fraction, angle) => app.modes.setPracticeWind(fraction, angle),
    onReset: () => app.modes.resetPractice(),
    onSwitchView: () => app.modes.switchRangeView(),
    onNewGround: () => app.modes.newRangeGround(),
  });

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

  // Authoritative Multiplayer WebSocket Client
  app.lobby = createOnlineLobby(app);
  const networkClient = app.lobby.client;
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
    onPreviewChange: (params) => app.modes.previewSetup(params),
    onStartMatch: (config) => app.modes.startFromSetup(config),
    onOpenEditor: () => {
      sound.unlock();
      app.modes.toEditor(app.mapChoice.selectedId);
    },
    onOpenMultiplayer: () => {
      sound.unlock();
      app.modes.toLobby();
    },
    onRejoinRoom: () => app.lobby.rejoin(),
    onSelectCustomMap: (mapId) => app.modes.selectSetupMap(mapId),
    onEditCustomMap: (mapId) => {
      sound.unlock();
      app.modes.toEditor(mapId);
    },
    onDeleteCustomMap: (mapId) => app.modes.deleteCustomMap(mapId),
    onImportCustomMapFile: (rawJson) => app.modes.importCustomMapFile(rawJson),
  }));

  const lobbyOverlay = (app.lobbyOverlay = new LobbyOverlay(appRoot, app.lobby.callbacks));
  lobbyOverlay.setShowOthersMedia(loadShowOthersMedia());

  app.editorOverlay = new EditorOverlay(appRoot, createEditorCallbacks(app));

  const matchHud = (app.matchHud = new MatchHud(appRoot, {
    onPhrase: (index) => app.lobby.sendPhrase(index),
    onSelectWeapon: (weaponId) => {
      sound.unlock();
      if (!app.modes.session || app.modes.paused || endOverlay.isOpen() || !playerControls.isHumanTurn()) return;
      if (app.modes.session.selectWeapon(weaponId)) {
        app.placement.applyPostWeaponSelect(weaponId);
      }
    },
    onToggleCamera: () => {
      sound.unlock();
      const view = app.modes.session?.view ?? null;
      if (!view || app.modes.paused || endOverlay.isOpen()) return;
      if (app.placement.isTabletopForced(view)) {
        hybridCamera.setMode('tabletop');
        return;
      }
      hybridCamera.toggleMode();
    },
    onToggleFps: () => {
      sound.unlock();
      const view = app.modes.session?.view ?? null;
      if (!view || app.modes.paused || endOverlay.isOpen()) return;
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
      app.modes.pause();
    },
    onBackToEditor: () => app.modes.toEditor(),
    onToggleMute: () => {
      sound.unlock();
      sound.setMuted(!sound.isMuted());
      rememberAudio();
    },
    onDetachJetpack: () => {
      sound.unlock();
      const view = app.modes.session?.view ?? null;
      if (!app.modes.session || !view || !playerControls.isHumanActing()) return;
      if (view.activeTool?.kind === 'jetpack') {
        app.modes.session.detachJetpack();
        playerControls.holdFireUntilRelease();
      }
    },
    onDetachPogo: () => {
      sound.unlock();
      const view = app.modes.session?.view ?? null;
      if (!app.modes.session || !view || !playerControls.isHumanActing()) return;
      if (view.activeTool?.kind === 'pogo') {
        app.modes.session.detachPogo();
        playerControls.holdFireUntilRelease();
      }
    },
    onDetachParachute: () => {
      sound.unlock();
      const view = app.modes.session?.view ?? null;
      if (!app.modes.session || !view || !playerControls.isHumanActing()) return;
      if (view.activeTool?.kind === 'parachute') {
        app.modes.session.detachParachute();
        playerControls.holdFireUntilRelease();
      }
    },
    onFortSelectBuild: (kind) => {
      sound.unlock();
      const view = app.modes.session?.view ?? null;
      if (
        !app.modes.session ||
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
      const view = app.modes.session?.view ?? null;
      if (
        !app.modes.session ||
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
      const view = app.modes.session?.view ?? null;
      if (
        !app.modes.session ||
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
    onResume: () => app.modes.resume(),
    onRestartSameSeed: () => app.modes.restart(),
    onNewIsland: () => app.modes.newIsland(),
    onReturnToLobby: () => app.lobby.rematch(),
    onBackToSetup: () => app.modes.leaveFromEnd(),
    onEditMap: () => app.modes.editMap(),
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

  app.lobby.joinFromUrl();

  // Input listeners (Pointer Lock: the Level Editor's Creative Fly mode, and free look in matches)
  document.addEventListener('pointerlockchange', () => {
    if (playerControls.isPointerLocked()) {
      playerControls.noteLocked();
      // The lock arrives late: free look may have been switched off again meanwhile
      if (app.modes.mode !== 'editor' && !hybridCamera.freeLook) playerControls.exitPointerLockSafe();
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
    if (app.modes.mode === 'editor') app.editor.pointerLeave();
  });

  diorama.canvas.addEventListener('pointerdown', (e) => {
    sound.unlock();
    app.pointer.over = true;
    app.pointer.at = { x: e.clientX, y: e.clientY };

    if (app.modes.mode === 'editor' && app.editor.session) {
      app.editor.pointerDown(e);
      return;
    }

    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || app.modes.paused || endOverlay.isOpen()) return;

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
    if (app.modes.mode !== 'editor') app.pointer.over = e.target === diorama.canvas;

    if (app.modes.mode === 'editor' && app.editor.session) {
      app.editor.pointerMove(e);
      return;
    }

    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || app.modes.paused || endOverlay.isOpen()) return;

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
    if (app.modes.mode === 'editor' && app.editor.session) {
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
    if (app.modes.mode === 'editor') app.editor.pointerCancel();
    app.drag.active = false;
    app.drag.pointerId = -1;
    app.drag.button = -1;
  });

  diorama.canvas.addEventListener(
    'wheel',
    (e) => {
      const canZoomMatch =
        app.modes.mode === 'match' && app.modes.session !== null && !app.modes.paused && !endOverlay.isOpen();
      const canZoomEditor = app.modes.mode === 'editor' && app.editor.session !== null;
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
        if (app.modes.session && endOverlay.isPauseOpen()) {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          app.modes.resume();
        } else if (app.modes.mode === 'editor' && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      }
      return;
    }

    // Level Editor hotkeys & camera movement keys
    if (app.modes.mode === 'editor' && app.editor.session) {
      app.editor.keyDown(e);
      return;
    }

    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view) {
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
        app.modes.resume();
      } else if (!endOverlay.isOpen() && view.phase !== 'MATCH_OVER') {
        app.modes.pause();
      }
      return;
    }

    if (e.code === 'KeyM' && !e.repeat && !e.metaKey && !e.ctrlKey && app.modes.inTestMatch()) {
      app.modes.toEditor();
      return;
    }

    if (app.modes.paused || endOverlay.isOpen() || view.phase === 'MATCH_OVER') {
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
    if (app.modes.mode === 'editor') return 'menu';
    const view = app.modes.session?.view ?? null;
    if (app.modes.mode !== 'match' || !view || app.modes.paused || endOverlay.isOpen() || view.phase === 'MATCH_OVER') return 'menu';
    if (matchHud.isArsenalDrawerOpen()) return 'menu';
    return playerControls.isAwaitingPick() || app.placement.fort !== null ? 'pick' : 'play';
  };
  const pollGamepad = connectGamepad(
    diorama.canvas,
    padMode,
    () => Boolean(app.modes.session?.view.isCharging) && playerControls.isHumanControlling(),
    () => {
      const view = app.modes.session?.view;
      if (!app.modes.session || !view || !playerControls.isHumanActing() || view.activeTool !== null || !view.homingTarget) return false;
      if (view.selectedWeapon !== 'homing' && view.selectedWeapon !== 'falcon') return false;
      app.modes.session.clearHomingTarget();
      return true;
    },
    playerControls.skipOwnTurn,
  );

  // Phones and tablets: a coarse pointer, or the first real touch on a hybrid screen
  const touchControls = new TouchControls(appRoot, {
    key: (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true })),
    cancelShot: () => {
      if (!app.modes.session?.view.isCharging || !playerControls.isHumanControlling()) return false;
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

    const activeSession = app.modes.session;
    const view = activeSession?.view ?? null;

    if (activeSession !== null && view !== null) {
      app.modes.step(activeSession, view, frameDt);
      playerControls.perFrame(activeSession.view, frameDt);
      app.matchScene.draw(view, frameDt, app.modes.paused && activeSession.mode === 'local');
      app.modes.matchOver(view);
    } else if (app.modes.mode === 'editor' && app.editor.session !== null) {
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
