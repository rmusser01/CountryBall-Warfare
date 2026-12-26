// What the editor overlay's buttons and fields do.
import { READY_MADE } from '../sim/editor/ReadyMadeObjects';
import { clamp } from '../sim/core/math';
import { STRIP_STYLE_LABELS } from '../sim/game/Types';
import type { EditorOverlayCallbacks } from '../ui/EditorOverlay';
import { formatMapSummary } from '../ui/MapSelectorControl';
import type { App } from './App';
import { generateRandomSeed } from './MapChoice';

export function createEditorCallbacks(app: App): EditorOverlayCallbacks {
  return {
    onNameChange: (name) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.name = name;
      editorSession.dirty = true;
    },
    onSelectTool: (tool) => app.editor.selectTool(tool),
    onNewObject: () => app.editor.toggleObjectCapture(),
    onPickObject: (id) => {
      const object = [...READY_MADE, ...app.objectLibrary.list()].find((o) => o.id === id);
      if (object) app.editor.holdObject(object);
    },
    onRenameObject: (id, name) => {
      const res = app.objectLibrary.rename(id, name);
      if (!res.ok) app.editorOverlay.showToast(res.error, true);
      // The box already shows the name; rebuilding would swallow the click that ended the typing
      if (!res.ok || !name.trim()) app.editorOverlay.setObjects(app.objectLibrary.list());
    },
    onDeleteObject: (id) => {
      const res = app.objectLibrary.remove(id);
      if (!res.ok) app.editorOverlay.showToast(res.error, true);
      else if (app.editor.session?.stampShape?.id === id) app.editor.session.stampShape = null;
      app.editorOverlay.setObjects(app.objectLibrary.list());
    },
    onTurnObject: () => app.editor.session?.turnStamp(),
    onFlipObject: () => app.editor.session?.flipStamp(),
    onMirrorMap: () => app.editor.toggleMirrorPick(),
    onSelectShape: (shape) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.shape = shape;
    },
    onRadiusChange: (radius) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      const next = clamp(Math.round(radius * 2) / 2, 0.5, 10);
      editorSession.radius = next;
    },
    onSelectMaterial: (material) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.material = material;
    },
    onBoxHeightChange: (height) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.boxHeight = clamp(Math.round(height), 1, 40);
    },
    onBoxHollowChange: (hollow) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.boxHollow = hollow;
    },
    onToggleAutoGrass: (enabled) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.autoGrass = enabled;
    },
    onToggleTunnelMode: (mode) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.tunnelMode = mode;
    },
    onSelectSpawnTeam: (teamIndex) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.spawnTeamIndex = teamIndex;
    },
    onSelectFortOwner: (ownerTeam) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.fortOwnerTeam = ownerTeam;
    },
    onToggleFortMirrorX: (enabled) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.fortMirrorX = enabled;
    },
    onClearFortMarkers: () => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      if (editorSession.clearFortSlots()) {
        app.editorFiles.saveDraft();
        app.editorOverlay.showToast('Cleared Fort markers (Ctrl+Z to undo)');
      }
    },
    onToggleXray: () => app.editor.toggleXray(),
    onToggleCentreLine: () => app.editor.toggleCentreLine(),
    onSquareUp: () => app.editor.squareUp(),
    onToggleCreativeFly: () => app.editor.toggleFly(),
    onSelectMapSize: (nextSize) => {
      const editorSession = app.editor.session;
      if (!editorSession || editorSession.mapSize === nextSize) return;
      const cropped = editorSession.wouldCropSolidTerrain(nextSize);
      if (!editorSession.resizeMapSize(nextSize)) return;
      const preset = app.editor.refreshBoard();
      app.editorOverlay.showToast(
        `Resized to ${preset.label}${cropped ? ' (outer terrain cropped)' : ''} (Ctrl+Z to undo)`,
      );
    },
    onSelectBiome: (biome) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.setBiome(biome);
      app.diorama.mesher.setBiome(biome);
      editorSession.grid.markAllDirty();
      app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    },
    onWaterPreview: (val) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.setWaterLevelPreview(val);
      app.diorama.setWaterLevel(editorSession.waterLevel, true);
    },
    onWaterCommit: (before, after) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.commitWaterLevel(before, after);
      app.diorama.setBaseWaterLevel(editorSession.waterLevel);
      app.diorama.setWaterLevel(editorSession.waterLevel, true);
    },
    onApplyTemplate: (template) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      if (template === 'flat') {
        editorSession.applyFlatIslandTemplate();
      } else {
        editorSession.applyBlankOceanTemplate();
      }
      app.diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      app.diorama.mesher.syncDirtyChunks(editorSession.grid);
      if (!app.editor.state.creativeFly) app.editor.recenterHome();
      app.editorOverlay.showToast(
        template === 'ocean'
          ? 'Applied Blank Ocean (Ctrl+Z to undo)'
          : 'Applied Flat Island (Ctrl+Z to undo)',
      );
    },
    onLoadFortTemplate: (template, teamCount) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.loadFortTemplate(template, teamCount);
      app.editor.showFortArena();
      app.editorOverlay.showToast(`Loaded Fort Arena starter (${teamCount}T · Ctrl+Z to undo)`);
      // After the toast, so a failed autosave warning is not overwritten.
      app.editorFiles.saveDraft();
    },
    onRoll: (preset, countryMap) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.applyProceduralTemplate(
        preset,
        editorSession.biome,
        generateRandomSeed(),
        countryMap,
      );
      app.diorama.mesher.setBiome(editorSession.biome);
      editorSession.grid.markAllDirty();
      app.diorama.mesher.syncDirtyChunks(editorSession.grid);
      if (!app.editor.state.creativeFly) app.editor.recenterHome();
      const summary = formatMapSummary(preset, countryMap);
      app.editorOverlay.showToast(`Rolled ${summary} (Ctrl+Z to undo)`);
    },
    onSelectView: (view) => app.editor.selectView(view),
    onRollStrip: (style) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.applyStripTemplate(style, generateRandomSeed());
      app.editor.refreshBoard();
      app.editorOverlay.showToast(`Rolled ${STRIP_STYLE_LABELS[style]} (Ctrl+Z to undo)`);
    },
    onRemoveSpawn: (spawnId) => {
      const editorSession = app.editor.session;
      if (!editorSession) return;
      editorSession.removeSpawnById(spawnId);
    },
    onUndo: () => app.editor.undo(),
    onRedo: () => app.editor.redo(),
    onSave: () => void app.editorFiles.save(),
    onExport: () => app.editorFiles.exportMap(),
    onImportFile: (rawJson) => app.editorFiles.importMap(rawJson),
    onPlayMap: () => app.editorFiles.playMap(),
    onPlaytestForts: () => app.editorFiles.playtestForts(),
    onBackToSetup: () => app.editorFiles.backToSetup(),
  };
}
