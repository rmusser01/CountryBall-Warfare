import './style.css';
import { ObjectLibrary } from './storage/ObjectLibrary';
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
import { type App, Pointer } from './app/App';
import { MapChoice } from './app/MapChoice';
import { createSetupPreview } from './app/SetupPreview';
import { createOnlineLobby } from './app/OnlineLobby';
import { createModes } from './app/Modes';
import { installListeners } from './app/Listeners';
import { NetBanner } from './app/NetBanner';
import { drawEditorFrame } from './app/EditorFrame';
import { createEditorCallbacks } from './app/EditorCallbacks';
import { createEditorFiles } from './app/EditorFiles';
import { createEditorMode } from './app/EditorMode';
import { createMatchScene } from './app/MatchScene';
import { createPlacement } from './app/Placement';
import { createPlayerControls } from './app/PlayerControls';

const MAX_FRAME_DT = 0.1;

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
  app.controls = createPlayerControls(app);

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

  // the online side: its server client is built before the screens that use it
  app.lobby = createOnlineLobby(app);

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

  app.lobbyOverlay = new LobbyOverlay(appRoot, app.lobby.callbacks);
  app.lobbyOverlay.setShowOthersMedia(loadShowOthersMedia());

  app.editorOverlay = new EditorOverlay(appRoot, createEditorCallbacks(app));

  app.matchHud = new MatchHud(appRoot, {
    onPhrase: (index) => app.lobby.sendPhrase(index),
    onSelectWeapon: (weaponId) => app.controls.selectWeapon(weaponId),
    onToggleCamera: () => app.controls.toggleCamera(),
    onToggleFps: () => app.controls.toggleFps(),
    onToggleLook: () => app.controls.toggleLook(),
    onSkipTurn: app.controls.skipOwnTurn,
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
    onDetachJetpack: () => app.controls.detachJetpack(),
    onDetachPogo: () => app.controls.detachPogo(),
    onDetachParachute: () => app.controls.detachParachute(),
    onFortSelectBuild: (kind) => app.placement.chooseFort({ mode: 'build', kind }),
    onFortSelectUpgrade: () => app.placement.chooseFort({ mode: 'upgrade' }),
    onFortSelectRepair: () => app.placement.chooseFort({ mode: 'repair' }),
    onFortCancelPlacement: () => app.placement.clearFort(),
    onFortTrayToggle: (open) => app.placement.fortTray(open),
  });

  app.endOverlay = new EndOverlay(appRoot, {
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
  });

  // Boot into live 3D Setup Preview immediately
  app.setupPreview.refreshMaps(null);
  app.setupPreview.refreshLibraryFor('setup');
  app.setupPreview.build(setupOverlay.getPreviewParams());
  hybridCamera.setSetupPreview(true);
  setupOverlay.show();

  app.lobby.joinFromUrl();

  const pollInput = installListeners(app);

  // Fixed-timestep simulation + render loop
  const frame = (now: number): void => {
    requestAnimationFrame(frame);

    // Never step or handle input on blended render state (normally already restored below)
    renderInterp.restore();

    const rawDt = Math.max(0, (now - lastFrameMs) / 1000);
    lastFrameMs = now;
    const frameDt = Math.min(rawDt, MAX_FRAME_DT);
    elapsedTime += frameDt;
    pollInput(frameDt);

    const activeSession = app.modes.session;
    const view = activeSession?.view ?? null;

    if (activeSession !== null && view !== null) {
      app.modes.step(activeSession, view, frameDt);
      app.controls.perFrame(activeSession.view, frameDt);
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
