// The level editor's state: its session, entering and leaving, undo and redo, and what the mouse,
// wheel and keys do in it. Its panels are in EditorCallbacks, its files in EditorFiles.
import type { OrbitView } from '../render/HybridCamera';
import { EditorSession } from '../sim/editor/EditorSession';
import { isHillTool, type EditorToolId } from '../sim/editor/VoxelBrush';
import { clamp } from '../sim/core/math';
import {
  getMapSizePreset,
  VoxelMaterial,
  type Vec3,
} from '../sim/game/Types';
import type { EditorOverlayCallbacks } from '../ui/EditorOverlay';
import { createWheelStepper, editorKeyAction, flyClickTool, nextHillTool, toolHasSize } from '../ui/editorKeys';
import { strokeSamples } from '../ui/strokeSamples';
import { type App, PLACEMENT_CLICK_DRAG_PX, type PlacementRayHit, pointerRay } from './App';
import {
  computeBlockTargets,
  drawnEditorPin,
  getEditorCameraDir,
  isFortEditorTool,
  isStampTool,
  mirrorHalfAt,
  needsOrbitView,
  raycastEditorCenter,
  raycastEditorCursor,
  SPAWN_HOVER_RADIUS,
} from './EditorAim';
import { generateRandomSeed } from './MapChoice';

const CREATIVE_REPEAT_INTERVAL = 0.16;
const DOUBLE_TAP_W_MS = 280;
const EDITOR_MIN_CAMERA_DIST = 14;
const DEFAULT_MIN_CAMERA_DIST = 16;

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

/** What a frame needs to draw the editor. */
export interface EditorViewState {
  hoverHit: PlacementRayHit | null;
  /** The height a Flatten drag is held to. */
  flattenY: number | null;
  sculpting: boolean;
  creativeFly: boolean;
  xray: boolean;
  centreLine: boolean;
  fastFly: boolean;
}

export type EditorMode = ReturnType<typeof createEditorMode>;

export function createEditorMode(app: App) {
  let editorSession: EditorSession | null = null;
  let editorXrayEnabled = false;
  let editorCentreLine = true;
  let editorHoverHit: PlacementRayHit | null = null;
  let editorFlattenY: number | null = null;
  let editorSculpting = false;
  let editorCreativeFly = false;
  /** What fly mode goes back to when the picked tool does not work in it. */
  let lastFlyTool: EditorToolId = 'add';
  let editorReturnView: { session: EditorSession; view: OrbitView } | null = null;
  let editorFastFly = false;
  let wSprintActive = false;
  let lastWTapMs = 0;
  let creativeHoldButton: 0 | 2 | null = null;
  let creativeRepeatTimer = 0;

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

  const cancelEditorModes = (): void => {
    if (!editorSession) return;
    editorSession.cancelCapture();
    editorSession.mirrorPicking = false;
  };

  const setEditorCreativeMode = (enabled: boolean): void => {
    if (!editorSession || app.modes.mode !== 'editor') return;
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
      app.camera.setEditorFlyMode(true, editorSession.grid);
    } else {
      editorCreativeFly = false;
      lastFlyTool = editorSession.tool;
      app.controls.exitPointerLockSafe();
      app.camera.setEditorFlyMode(false);
      app.editorRenderer.updateBlockCursor(false, null, null, editorSession.material);
    }
    editorHoverHit = null;
    app.diorama.setFogForViewDistance(enabled ? 0 : app.camera.getOrbitView().distance);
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
      app.camera.setSideBoard(grid.sizeX, grid.sizeY, grid.planeZ);
      app.camera.setSideInset(216 / window.innerWidth); // the tool rail covers the left edge
      app.camera.frameBoard(center, app.diorama.camera.aspect);
      app.diorama.setFogForViewDistance(app.camera.getOrbitView().distance);
      return;
    }
    if (editorCreativeFly) {
      app.camera.setEditorFlyMode(false);
      app.camera.recenter(center);
      app.camera.update(app.diorama.camera, null, editorSession.grid, 0);
      app.camera.setEditorFlyMode(true, editorSession.grid);
    } else {
      app.camera.frameBoard(center, app.diorama.camera.aspect);
      app.diorama.setFogForViewDistance(app.camera.getOrbitView().distance);
    }
  };

  /** Not while flying, where the mouse aims, nor on a side view map, which is always square. */
  const squareUpEditorView = (): void => {
    if (editorSession && !editorSession.grid.strip && !editorCreativeFly) app.camera.squareUp();
  };

  const leave = (): void => {
    commitActiveEditorStroke();
    // An armed mirror pick or capture must not be waiting when the editor comes back
    cancelEditorModes();
    app.controls.exitPointerLockSafe();
    editorCreativeFly = false;
    editorFastFly = false;
    wSprintActive = false;
    editorHoverHit = null;
    editorXrayEnabled = false;
    app.camera.setEditorFlyMode(false);
    app.editorRenderer.updateBlockCursor(false, null, null, VoxelMaterial.GRASS);
    app.editorRenderer.setFortHoverPreview(null, 'add', [], null, null);
    app.editorRenderer.setVisible(false);
    app.editorOverlay.setFortHoverHint(null);
    app.editorOverlay.hide();
    app.camera.setMinDistance(DEFAULT_MIN_CAMERA_DIST);
    app.diorama.setFogForViewDistance(0);
    app.diorama.fogTexture.setCutaway(false);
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
    const camDir = getEditorCameraDir(app.diorama.camera);
    session.applyDab(center, hit.normal, camDir, isInitialClick);
  };

  const executeCreativeAction = (button: 0 | 2, isInitialClick: boolean): void => {
    if (!editorSession) return;
    const tool = flyClickTool(editorSession.tool, button);
    const hit = raycastEditorCenter(editorSession, app.diorama.camera, editorFlattenY);
    editorHoverHit = hit;
    if (!hit || !tool) return;

    if (tool === 'spawn') {
      if (isInitialClick) {
        const res = editorSession.placeOrToggleSpawn(hit.point, hit.normal);
        if (res.action === 'rejected' && res.reason) {
          app.editorOverlay.showToast(res.reason, true);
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
          app.camera.getEditorFlyPosition(),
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

    app.diorama.mesher.syncDirtyChunks(editorSession.grid);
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
      ? raycastEditorCenter(editorSession, app.diorama.camera, editorFlattenY)
      : app.pointer.at
        ? raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, app.pointer.at.x, app.pointer.at.y, editorFlattenY)
        : null;
    if (!hit || !hit.voxel) return;
    const picked = editorSession.pickMaterialAt(hit.voxel.x, hit.voxel.y, hit.voxel.z);
    if (picked !== null) {
      const label = EDITOR_MATERIAL_NAMES[picked] ?? 'Block';
      app.editorOverlay.showToast(`Picked: ${label}`);
    }
  };

  /** The board for the editor's map: a side view map has its own sizes and backdrop. */
  const ensureEditorBoard = (s: EditorSession) =>
    app.setupPreview.ensureBoardSize(s.mapSize, s.waterLevel, s.grid.strip ? 'side' : undefined);

  /** Rebuilds the board for the session's current size and recentres the camera. */
  const refreshEditorBoard = () => {
    const session = editorSession!;
    if (session.grid.strip) {
      setEditorCreativeMode(false);
      editorXrayEnabled = false;
      app.diorama.fogTexture.setCutaway(false);
    }
    const preset = ensureEditorBoard(session);
    app.diorama.mesher.setBiome(session.biome);
    session.grid.markAllDirty();
    app.diorama.mesher.syncDirtyChunks(session.grid);
    app.diorama.setWaterLevel(session.waterLevel, true);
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
      app.diorama.mesher.setBiome(editorSession.biome);
      app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    }
    if (res.waterChanged) {
      app.diorama.setBaseWaterLevel(editorSession.waterLevel);
      app.diorama.setWaterLevel(editorSession.waterLevel, true);
    }
  };

  const performEditorRedo = (): void => {
    if (!editorSession) return;
    const res = editorSession.redo();
    if (!res.applied) return;
    if (res.sizeChanged) {
      refreshEditorBoard();
    } else if (res.gridChanged) {
      app.diorama.mesher.setBiome(editorSession.biome);
      app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    }
    if (res.waterChanged) {
      app.diorama.setBaseWaterLevel(editorSession.waterLevel);
      app.diorama.setWaterLevel(editorSession.waterLevel, true);
    }
  };

  /** Every discard of the live editor session goes through here so dirty work survives as a draft. */
  const dropEditorSession = (): void => {
    app.editorFiles.saveDraft();
    editorSession = null;
    editorReturnView = null;
  };

  /** The editor's part of entering it, on the given map (none: the live session, or a new one). */
  const enter = (
    fromCustomMapId?: string | null,
    initialToast?: { msg: string; isError?: boolean },
  ): void => {
    const previewParams = app.setupPreview.params;
    const editorCountryMap = previewParams.resolvedCountryMap ?? previewParams.countryMap;
    let toast = initialToast;

    if (fromCustomMapId === undefined && editorSession !== null) {
      // Reuse preserved live EditorSession (unsaved edits + Undo/Redo intact)
    } else if (typeof fromCustomMapId === 'string' && fromCustomMapId.length > 0) {
      if (editorSession !== null && editorSession.mapId === fromCustomMapId) {
        // Reuse preserved live EditorSession for the same map ID
      } else {
        const loaded = app.mapLibrary.loadMap(fromCustomMapId);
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
      const previewGrid = app.setupPreview.grid;
      const preset = getMapSizePreset(previewParams.mapSize);
      const hasCleanPreview =
        !app.setupPreview.dirty &&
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
    app.editorOverlay.setTeamSizes(app.setupOverlay.getCurrentConfig().teams.map((t) => t.nations.length));
    app.controls.exitPointerLockSafe();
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
    app.diorama.mesher.setBiome(activeEditor.biome);
    activeEditor.grid.markAllDirty();
    app.diorama.mesher.syncDirtyChunks(activeEditor.grid);
    app.diorama.setWaterLevel(activeEditor.waterLevel, true);
    app.diorama.fogTexture.setEnabled(false);
    app.diorama.fogTexture.setCutaway(false);
    app.diorama.fogTexture.resetImmediate(null);

    app.camera.setSetupPreview(false);
    app.camera.setEditorFlyMode(false);
    app.camera.setMode('tabletop');
    app.camera.setMinDistance(EDITOR_MIN_CAMERA_DIST);
    // Frame first: it raises the zoom limit a saved zoomed-out view needs
    recenterEditorCamera(editorHomeTarget());
    if (editorReturnView?.session === activeEditor) {
      app.camera.restoreOrbitView(editorReturnView.view);
      app.diorama.setFogForViewDistance(editorReturnView.view.distance);
    }
    editorReturnView = null;

    app.editorRenderer.setVisible(true);
    app.editorRenderer.updateBoxPreview(null);
    app.editorRenderer.updateObjectPreview(null, null, 'temperate');
    app.editorRenderer.updateMirrorGuide(null);
    app.editorRenderer.updateBlockCursor(false, null, null, activeEditor.material);
    app.editorRenderer.updateBrushCursor(
      false,
      null,
      activeEditor.shape,
      activeEditor.radius,
      activeEditor.tool,
      activeEditor.material,
      null,
    );
    app.editorRenderer.syncSpawnPins(
      activeEditor.spawns,
      (pin) => activeEditor.validateSpawnPin(pin),
      null,
      app.modes.elapsedTime,
      app.diorama.camera.position,
    );
    app.editorRenderer.syncFortMarkers(
      activeEditor.fortSlots,
      activeEditor.fortSlotsVersion,
      activeEditor.getFortValidation(),
      activeEditor.fortBridgeSourceId,
      app.modes.elapsedTime,
    );
    app.editorRenderer.setFortHoverPreview(
      null,
      activeEditor.tool,
      activeEditor.fortSlots,
      activeEditor.fortBridgeSourceId,
      null,
    );
    app.editorOverlay.setFortHoverHint(null);

    app.editorOverlay.setTerrainSelection(previewParams.preset, editorCountryMap);
    app.editorOverlay.setObjects(app.objectLibrary.list());
    app.editorOverlay.show();
    app.editorOverlay.sync(activeEditor, editorXrayEnabled, null, false, false, false);
    if (toast) {
      app.editorOverlay.showToast(toast.msg, toast.isError);
    }
  };

  const pointerDown = (e: PointerEvent): void => {
    if (!editorSession) return;
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== app.diorama.canvas
    ) {
      document.activeElement.blur();
    }

    if (editorCreativeFly) {
      // First click acquiring Pointer Lock MUST NOT break or place a block
      if (!app.controls.isPointerLocked()) {
        if (e.button === 0) app.controls.requestPointerLockSafe();
        return;
      }

      if (e.button === 1) {
        e.preventDefault();
        pickEditorBlockUnderCrosshair();
        return;
      }

      if (e.button === 0 || e.button === 2) {
        const hit = raycastEditorCenter(editorSession, app.diorama.camera, editorFlattenY);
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

    app.drag.active = true;
    app.drag.pointerId = e.pointerId;
    app.drag.button = e.button;
    app.drag.startX = e.clientX;
    app.drag.startY = e.clientY;
    app.drag.lastX = e.clientX;
    app.drag.lastY = e.clientY;
    app.drag.totalDist = 0;
    app.drag.shift = e.shiftKey;

    if (e.button === 0 && !e.shiftKey && !editorSession.mirrorPicking) {
      const hit = raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, e.clientX, e.clientY, editorFlattenY);
      editorHoverHit = hit;
      const drawnPin =
        editorSession.tool === 'spawn' ? drawnEditorPin(editorSession, app.diorama.camera, app.diorama.canvas, app.editorRenderer, editorCreativeFly, e.clientX, e.clientY, hit) : null;
      if (drawnPin) {
        editorSession.removeSpawnById(drawnPin.id);
      } else if (hit) {
        if (editorSession.tool === 'spawn') {
          const res = editorSession.placeOrToggleSpawn(hit.point, hit.normal);
          if (res.action === 'rejected' && res.reason) {
            app.editorOverlay.showToast(res.reason, true);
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
          app.diorama.mesher.syncDirtyChunks(editorSession.grid);
        }
      }
    }
  };

  const pointerMove = (e: PointerEvent): void => {
    if (!editorSession) return;
    if (editorCreativeFly) {
      if (app.controls.isPointerLocked()) {
        const { dx, dy } = app.controls.lookDelta(e);
        app.camera.lookEditorFly(dx, dy);
        if (editorSession.boxDragging && e.buttons & 2) cancelEditorModes(); // as in the orbit view
      }
      return;
    }

    app.pointer.over = e.target === app.diorama.canvas;
    if (app.pointer.over || editorSculpting) {
      editorHoverHit = raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, e.clientX, e.clientY, editorFlattenY);
    } else {
      editorHoverHit = null;
    }

    if (
      !app.drag.active ||
      (app.drag.pointerId !== -1 && e.pointerId !== app.drag.pointerId)
    ) {
      return;
    }

    const dx = e.clientX - app.drag.lastX;
    const dy = e.clientY - app.drag.lastY;
    const from = { x: app.drag.lastX, y: app.drag.lastY };
    app.drag.lastX = e.clientX;
    app.drag.lastY = e.clientY;
    app.drag.totalDist += Math.hypot(dx, dy);

    if (editorSession.boxDragging) {
      // A second button pressed mid-drag arrives here, not as a pointerdown: right cancels
      if (e.buttons & 2) {
        cancelEditorModes();
      } else {
        const ray = pointerRay(app.diorama, e.clientX, e.clientY);
        if (ray) editorSession.dragBox(ray.origin, ray.dir);
      }
      return;
    }

    if (editorSculpting) {
      if (!isHillTool(editorSession.tool)) {
        // Pointer events skip pixels on a fast drag: brush the points in between too
        for (const p of strokeSamples(from, { x: e.clientX, y: e.clientY })) {
          const hit = raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, p.x, p.y, editorFlattenY);
          if (hit) applyEditorDabAtHit(editorSession, hit, false);
        }
        app.diorama.mesher.syncDirtyChunks(editorSession.grid);
      }
      return;
    }

    if (app.drag.button === 1 || app.drag.shift || e.shiftKey) {
      app.camera.pan(dx, dy);
    } else if (app.drag.button === 2) {
      app.camera.orbit(dx, dy);
    }
  };

  const pointerUp = (e: PointerEvent): void => {
    if (!editorSession) return;
    if (editorCreativeFly) {
      if (e.button === 0 && editorSession.finishBox() > 0) {
        app.diorama.mesher.syncDirtyChunks(editorSession.grid);
      }
      if (creativeHoldButton === null || e.button === creativeHoldButton) {
        commitActiveEditorStroke();
      }
      return;
    }
    const wasSculpting = editorSculpting;
    const wasShortLeftClick =
      !wasSculpting &&
      app.drag.active &&
      (app.drag.pointerId === -1 || e.pointerId === app.drag.pointerId) &&
      app.drag.button === 0 &&
      !app.drag.shift &&
      !e.shiftKey &&
      app.drag.totalDist <= PLACEMENT_CLICK_DRAG_PX;
    // A short right click (a right drag orbits) drops a capture or a mirror pick
    if (e.button === 2 && app.drag.button === 2 && app.drag.totalDist <= PLACEMENT_CLICK_DRAG_PX) {
      cancelEditorModes();
    }
    const endsCapture = e.button === 0 && editorSession.capturingObject;
    if (endsCapture) {
      const captured = editorSession.finishCapture();
      // The Move tool keeps what it lifted in hand; New object saves it
      const added = captured?.ok && editorSession.tool !== 'move' ? app.objectLibrary.add(captured.shape) : captured;
      if (added && !added.ok) {
        app.editorOverlay.showToast(added.error, true);
      } else if (added && 'object' in added) {
        app.editorOverlay.setObjects(app.objectLibrary.list());
        editorSession.stampShape = added.object;
        app.editorOverlay.showToast(`Saved ${added.object.name}`);
      }
    }
    if (e.button === 0 && editorSession.boxDragging && editorSession.finishBox() > 0) {
      app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    }
    commitActiveEditorStroke();
    if (app.drag.active && (app.drag.pointerId === -1 || e.pointerId === app.drag.pointerId)) {
      app.drag.active = false;
      app.drag.pointerId = -1;
      app.drag.button = -1;
    }
    if (wasShortLeftClick && editorSession.mirrorPicking) {
      const keep = mirrorHalfAt(editorSession, raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, e.clientX, e.clientY, editorFlattenY)?.point);
      const res = keep ? editorSession.mirrorMap(keep) : null;
      if (res && !res.ok) {
        app.editorOverlay.showToast(res.reason, true);
      } else if (res) {
        app.diorama.mesher.syncDirtyChunks(editorSession.grid);
        app.editorOverlay.showToast('Mirrored the map (Ctrl+Z to undo)');
        app.editorFiles.saveDraft();
      }
    } else if (wasShortLeftClick && !endsCapture && isStampTool(editorSession.tool)) {
      const hit = raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, e.clientX, e.clientY, editorFlattenY) ?? editorHoverHit;
      if (hit && editorSession.stampObject(hit) > 0) {
        app.diorama.mesher.syncDirtyChunks(editorSession.grid);
        app.editorFiles.saveDraft();
      }
    } else if (wasShortLeftClick && isFortEditorTool(editorSession.tool)) {
      const hit = raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, e.clientX, e.clientY, editorFlattenY) ?? editorHoverHit;
      if (hit) {
        const res =
          editorSession.tool === 'fort_keep'
            ? editorSession.toggleFortKeep(hit.point)
            : editorSession.tool === 'fort_slot'
              ? editorSession.toggleFortSlot(hit.point)
              : editorSession.clickFortBridge(hit.point);
        if (res.action === 'rejected' && res.reason) {
          app.editorOverlay.showToast(res.reason, true);
        } else if (
          res.action === 'placed' ||
          res.action === 'removed' ||
          res.action === 'linked' ||
          res.action === 'unlinked'
        ) {
          app.editorFiles.saveDraft();
        }
        app.editorOverlay.sync(
          editorSession,
          editorXrayEnabled,
          hit.point,
          editorCreativeFly,
          false,
          false,
        );
      }
    }
  };

  const pointerCancel = (): void => {
    if (editorSession) commitActiveEditorStroke();
  };

  const pointerLeave = (): void => {
    if (!editorSculpting && !editorCreativeFly) {
      editorHoverHit = null;
    }
  };

  const wheel = (e: WheelEvent): void => {
    if (!editorSession) return;
    const lineMult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    // Shift turns a wheel sideways on some systems. A trackpad pinch (ctrlKey) always zooms.
    const rawDelta = (e.shiftKey && e.deltaY === 0 ? e.deltaX : e.deltaY) * lineMult;
    if (
      !e.ctrlKey &&
      (editorCreativeFly || e.shiftKey) &&
      (toolHasSize(editorSession.tool) || setsBoxHeight(editorSession))
    ) {
      const step = wheelStep(rawDelta);
      if (step !== 0) stepEditorSize(step);
      return;
    }
    if (editorCreativeFly) {
      if (rawDelta !== 0) {
        app.camera.moveEditorFly(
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
    if (editorSession.grid.strip) {
      app.camera.zoom(wheel);
    } else {
      const hit = raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, e.clientX, e.clientY, editorFlattenY);
      app.camera.zoomToward(Math.exp(wheel * 0.02), hit?.point ?? null);
    }
  };

  const keyDown = (e: KeyboardEvent): void => {
    if (!editorSession) return;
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
        void app.editorFiles.save();
        return;
      }
      return;
    }

    if (e.code === 'Space' || e.code === 'Backspace' || e.code === 'Delete') {
      e.preventDefault();
    }

    app.controls.holdKey(e.code);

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
        app.editorOverlay.sync(
          editorSession,
          editorXrayEnabled,
          editorHoverHit?.point ?? null,
          editorCreativeFly,
          app.controls.isPointerLocked(),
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
          app.diorama.fogTexture.setCutaway(false);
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
          (app.pointer.over && app.pointer.at
            ? drawnEditorPin(editorSession, app.diorama.camera, app.diorama.canvas, app.editorRenderer, editorCreativeFly, app.pointer.at.x, app.pointer.at.y, editorHoverHit)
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
  };

  const keyUp = (e: KeyboardEvent): void => {
    if (e.code === 'KeyW') {
      wSprintActive = false;
    }
  };

  const blur = (): void => {
    if (editorSession) {
      commitActiveEditorStroke();
    }
    wSprintActive = false;
  };

  const pointerLockLost = (): void => {
    commitActiveEditorStroke();
    wSprintActive = false;
  };

  /** Fly view, each frame: a held button repeats inside one stroke; without the pointer lock the stroke ends. */
  const repeatHeld = (frameDt: number, pointerLocked: boolean): void => {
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
  };

  // What the panel callbacks and the file code change in the mode's state.

  const selectTool = (tool: EditorToolId): void => {
    if (!editorSession) return;
    commitActiveEditorStroke();
    if (needsOrbitView(tool) && editorCreativeFly) {
      setEditorCreativeMode(false);
    }
    editorSession.mirrorPicking = false;
    editorSession.tool = tool;
  };

  const toggleObjectCapture = (): void => {
    if (!editorSession) return;
    commitActiveEditorStroke();
    editorSession.mirrorPicking = false;
    if (editorSession.capturingObject) editorSession.cancelCapture();
    else editorSession.startObjectCapture();
  };

  const holdObject = (object: NonNullable<EditorSession['stampShape']>): void => {
    if (!editorSession) return;
    commitActiveEditorStroke();
    if (editorCreativeFly) setEditorCreativeMode(false);
    editorSession.tool = 'objects';
    cancelEditorModes();
    editorSession.stampShape = object;
  };

  const toggleMirrorPick = (): void => {
    if (!editorSession) return;
    commitActiveEditorStroke();
    if (editorCreativeFly) setEditorCreativeMode(false);
    const picking = !editorSession.mirrorPicking;
    cancelEditorModes();
    editorSession.mirrorPicking = picking;
  };

  const toggleXray = (): void => {
    editorXrayEnabled = !editorXrayEnabled;
    if (!editorXrayEnabled) {
      app.diorama.fogTexture.setCutaway(false);
    }
  };

  /** A new Fort Arena starter on the session: its board, with the camera over the middle. */
  const showFortArena = (): void => {
    if (!editorSession) return;
    const preset = ensureEditorBoard(editorSession);
    app.diorama.mesher.setBiome(editorSession.biome);
    editorSession.grid.markAllDirty();
    app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    app.diorama.setBaseWaterLevel(editorSession.waterLevel);
    app.diorama.setWaterLevel(editorSession.waterLevel, true);
    recenterEditorCamera({
      x: preset.sizeX * 0.5,
      y: Math.max(10, editorSession.waterLevel + 4),
      z: preset.sizeZ * 0.5,
    });
    editorHoverHit = null;
    editorFlattenY = null;
  };

  const selectView = (view: Parameters<EditorOverlayCallbacks['onSelectView']>[0]): void => {
    if (!editorSession || (view === 'side') === editorSession.grid.strip) return;
    commitActiveEditorStroke();
    cancelEditorModes();
    setEditorCreativeMode(false);
    editorSession.setView(view, generateRandomSeed());
    refreshEditorBoard();
    app.editorOverlay.showToast(`New ${view === 'side' ? 'Side View' : '3D'} map (Ctrl+Z to undo)`);
  };

  /** Out of the fly view, keeping the orbit view to come back to after the playtest. */
  const holdViewForPlaytest = (): void => {
    if (!editorSession) return;
    setEditorCreativeMode(false);
    editorReturnView = { session: editorSession, view: app.camera.getOrbitView() };
  };

  return {
    get session(): EditorSession | null {
      return editorSession;
    },
    /** Live: each read is what the editor holds now. */
    state: {
      get hoverHit() {
        return editorHoverHit;
      },
      get flattenY() {
        return editorFlattenY;
      },
      get sculpting() {
        return editorSculpting;
      },
      get creativeFly() {
        return editorCreativeFly;
      },
      get xray() {
        return editorXrayEnabled;
      },
      get centreLine() {
        return editorCentreLine;
      },
      get fastFly() {
        return editorFastFly || wSprintActive;
      },
    } as Readonly<EditorViewState>,
    enter,
    leave,
    /** Makes this the live session; `enter` then shows it. */
    adopt(next: EditorSession): void {
      editorSession = next;
    },
    drop: dropEditorSession,
    selectTool,
    toggleObjectCapture,
    holdObject,
    toggleMirrorPick,
    toggleXray,
    toggleCentreLine(): void {
      editorCentreLine = !editorCentreLine;
    },
    squareUp: squareUpEditorView,
    toggleFly(): void {
      setEditorCreativeMode(!editorCreativeFly);
    },
    refreshBoard: refreshEditorBoard,
    recenterHome(): void {
      recenterEditorCamera(editorHomeTarget());
    },
    showFortArena,
    selectView,
    holdViewForPlaytest,
    undo: performEditorUndo,
    redo: performEditorRedo,
    pointerDown,
    pointerMove,
    pointerUp,
    pointerCancel,
    pointerLeave,
    wheel,
    keyDown,
    keyUp,
    blur,
    pointerLockLost,
    repeatHeld,
    setHover(hit: PlacementRayHit | null): void {
      editorHoverHit = hit;
    },
  };
}
