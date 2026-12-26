// One frame of the level editor: the camera moves, held tools carry on, cursors and markers are drawn.
import { EDITOR_RAY_MAX_DIST } from '../render/HybridCamera';
import { isHillTool } from '../sim/editor/VoxelBrush';
import type { Vec3 } from '../sim/game/Types';
import { flyInput } from '../ui/editorKeys';
import { type App, isEditableElementFocused, pointerRay } from './App';
import {
  computeBlockTargets,
  computeEditorTunnelDir,
  CREATIVE_BRUSH_REACH,
  drawnEditorPin,
  getEditorCameraDir,
  isFortEditorTool,
  isStampTool,
  mirrorHalfAt,
  raycastEditorCenter,
  raycastEditorCursor,
  raycastEditorFromNdc,
  SPAWN_HOVER_RADIUS,
} from './EditorAim';

/** Only while there is a session. */
export function drawEditorFrame(app: App, frameDt: number): void {
  const editor = app.editor;
  const editorSession = editor.session!;
  const state = editor.state;
  const pointerLocked = app.controls.isPointerLocked();
  const fastFlyActive = state.fastFly;

  if (state.creativeFly) {
    if (!isEditableElementFocused(null)) {
      const { forward, right, up } = flyInput(app.controls.held);
      if (forward !== 0 || right !== 0 || up !== 0) {
        app.camera.moveEditorFly(forward, right, up, fastFlyActive, frameDt);
      }
    }

    app.camera.update(app.diorama.camera, null, editorSession.grid, frameDt);

    editor.repeatHeld(frameDt, pointerLocked);

    app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    editor.setHover(pointerLocked ? raycastEditorCenter(editorSession, app.diorama.camera, state.flattenY) : null);
  } else {
    // Continuous WASD world pan in Tabletop Orbit
    if (!isEditableElementFocused(null)) {
      const forwardInput = (app.controls.held.has('KeyW') ? 1 : 0) - (app.controls.held.has('KeyS') ? 1 : 0);
      const rightInput = (app.controls.held.has('KeyD') ? 1 : 0) - (app.controls.held.has('KeyA') ? 1 : 0);
      if (forwardInput !== 0 || rightInput !== 0) {
        app.camera.panByInput(forwardInput, rightInput, frameDt);
      }
    }

    if (!state.sculpting && !editorSession.grid.strip) {
      app.camera.followGround(editorSession.grid, editorSession.waterLevel, frameDt);
    }
    app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    app.camera.update(app.diorama.camera, null, state.sculpting ? editorSession.aimGrid : editorSession.grid, frameDt);

    if (app.pointer.at && (app.pointer.over || state.sculpting)) {
      editor.setHover(raycastEditorCursor(editorSession, app.diorama.camera, app.diorama.canvas, app.pointer.at.x, app.pointer.at.y, state.flattenY));
    } else if (!state.sculpting) {
      editor.setHover(null);
    }
    if (state.sculpting && isHillTool(editorSession.tool) && state.hoverHit) {
      editorSession.holdRaise(
        frameDt,
        editorSession.brushCenter(state.hoverHit.point, state.hoverHit.normal),
        state.hoverHit.normal,
        getEditorCameraDir(app.diorama.camera),
      );
      app.diorama.mesher.syncDirtyChunks(editorSession.grid);
    }
  }

  const { hoverHit: editorHoverHit, creativeFly: editorCreativeFly, xray: editorXrayEnabled, centreLine: editorCentreLine } = state;

  app.diorama.fogTexture.setCutaway(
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
    app.editorRenderer.updateBlockCursor(
      breakVoxel !== null || placeVoxel !== null,
      onFront(breakVoxel, sizeZ - 1),
      onFront(placeVoxel, sizeZ - 1),
      editorSession.material,
    );
  } else {
    app.editorRenderer.updateBlockCursor(false, null, null, editorSession.material);
    const brushPos =
      editorHoverHit && !editorSession.mirrorPicking && editorSession.tool !== 'box' && !isStampTool(editorSession.tool)
      ? editorSession.brushCenter(editorHoverHit.point, editorHoverHit.normal)
      : null;
    const tunnelDir =
      editorSession.tool === 'tunnel' && editorHoverHit
        ? computeEditorTunnelDir(editorSession, app.diorama.camera, editorHoverHit.normal)
        : null;
    app.editorRenderer.updateBrushCursor(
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
    (app.pointer.over && app.pointer.at
      ? drawnEditorPin(editorSession, app.diorama.camera, app.diorama.canvas, app.editorRenderer, editorCreativeFly, app.pointer.at.x, app.pointer.at.y, editorHoverHit)
      : null) ??
    (editorHoverHit !== null
      ? editorSession.findNearestSpawn(editorHoverHit.point, SPAWN_HOVER_RADIUS)
      : null);
  const sessionRef = editorSession;
  app.editorRenderer.syncSpawnPins(
    sessionRef.spawns,
    (pin) => sessionRef.validateSpawnPin(pin),
    hoveredPin?.id ?? null,
    app.modes.elapsedTime,
    app.diorama.camera.position,
  );
  app.editorRenderer.syncFortMarkers(
    sessionRef.fortSlots,
    sessionRef.fortSlotsVersion,
    sessionRef.getFortValidation(),
    sessionRef.fortBridgeSourceId,
    app.modes.elapsedTime,
  );
  if (!editorCreativeFly && !sessionRef.mirrorPicking && isFortEditorTool(sessionRef.tool)) {
    const fortPreview = editorHoverHit
      ? sessionRef.previewFortPlacement(editorHoverHit.point)
      : null;
    app.editorRenderer.setFortHoverPreview(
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
    app.editorOverlay.setFortHoverHint(fortHint);
  } else {
    app.editorRenderer.setFortHoverPreview(null, sessionRef.tool, sessionRef.fortSlots, null, null);
    app.editorOverlay.setFortHoverHint(null);
  }

  // Box tool: the dragged box with its size, or the block the box would start at.
  // Re-aimed every frame, so moving the camera mid-drag moves the far corner too
  if (sessionRef.boxDragging && editorCreativeFly) {
    sessionRef.dragBox(app.diorama.camera.position, getEditorCameraDir(app.diorama.camera), CREATIVE_BRUSH_REACH);
  } else if (sessionRef.boxDragging && app.pointer.at) {
    const ray = pointerRay(app.diorama, app.pointer.at.x, app.pointer.at.y);
    if (ray) sessionRef.dragBox(ray.origin, ray.dir);
  }
  let boxRange = sessionRef.boxPreview;
  if (boxRange) {
    const { min, max } = boxRange;
    const across = `${max.x - min.x + 1} × ${max.y - min.y + 1}`;
    app.editorOverlay.setFortHoverHint(strip ? across : `${across} × ${max.z - min.z + 1}`);
  } else if ((sessionRef.tool === 'box' || sessionRef.capturingObject) && !sessionRef.mirrorPicking && editorHoverHit) {
    boxRange = sessionRef.boxHover(editorHoverHit);
  }
  // While something is carried, the outline stays on its old spot
  app.editorRenderer.updateBoxPreview(boxRange ?? sessionRef.carrying);

  const stampHit = isStampTool(sessionRef.tool) && !sessionRef.mirrorPicking ? editorHoverHit : null;
  const stampOverlaps = stampHit !== null && sessionRef.stampOverlaps(stampHit);
  if (stampOverlaps) app.editorOverlay.setFortHoverHint('Runs into something already here');
  app.editorRenderer.updateObjectPreview(
    stampHit ? sessionRef.placedShape : null,
    stampHit ? sessionRef.stampOrigin(stampHit) : null,
    sessionRef.biome,
    stampOverlaps,
  );
  const keepHalf = sessionRef.mirrorPicking ? mirrorHalfAt(sessionRef, editorHoverHit?.point) : null;
  app.editorRenderer.updateMirrorGuide(
    sessionRef.mirrorPicking
      ? {
          sizeX: sessionRef.grid.sizeX,
          sizeZ: sessionRef.grid.sizeZ,
          y: sessionRef.waterLevel + 0.3,
          replace: keepHalf === 'low' ? 'high' : keepHalf === 'high' ? 'low' : null,
        }
      : null,
  );
  app.editorRenderer.updateCentreLine(editorCentreLine ? sessionRef.grid : null, sessionRef.waterLevel);
  if (sessionRef.mirrorPicking) {
    app.editorOverlay.setFortHoverHint('Click the half to keep');
  } else if (sessionRef.capturingObject && !sessionRef.boxDragging && sessionRef.tool !== 'move') {
    app.editorOverlay.setFortHoverHint('Drag around what you built');
  }

  app.editorOverlay.sync(
    sessionRef,
    editorXrayEnabled,
    editorHoverHit?.point ?? null,
    editorCreativeFly,
    pointerLocked,
    fastFlyActive,
    pointerLocked &&
      editorHoverHit === null &&
      raycastEditorFromNdc(editorSession, app.diorama.camera, 0, 0, EDITOR_RAY_MAX_DIST, false, state.flattenY) !== null,
    editorCentreLine,
  );
}
