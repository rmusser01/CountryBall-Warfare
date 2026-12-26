// Where the editor's pointer or crosshair ray lands, and what a tool would touch there.
import * as THREE from 'three';
import type { EditorRenderer } from '../render/EditorRenderer';
import { EDITOR_RAY_MAX_DIST } from '../render/HybridCamera';
import type { EditorSession } from '../sim/editor/EditorSession';
import type { MirrorKeep } from '../sim/editor/MapMirror';
import { isHillTool, type EditorToolId } from '../sim/editor/VoxelBrush';
import { clamp } from '../sim/core/math';
import type { Vec3 } from '../sim/game/Types';
import { raycastVoxels } from '../sim/physics/VoxelRaycast';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { type PlacementRayHit, pointerNdc, raycaster } from './App';

const CREATIVE_BLOCK_REACH = 48;
export const CREATIVE_BRUSH_REACH = 72;
export const SPAWN_HOVER_RADIUS = 1.8;

const tmpCameraDir = new THREE.Vector3(); // scratch

/** Tools that only work in the orbit view. */
export function needsOrbitView(tool: EditorToolId): boolean {
  return isStampTool(tool) || isFortEditorTool(tool);
}

/** Tools that show a thing on the pointer and place it with a click. */
export function isStampTool(tool: EditorToolId): boolean {
  return tool === 'objects' || tool === 'move';
}

export function isFortEditorTool(tool: EditorToolId): boolean {
  return tool === 'fort_keep' || tool === 'fort_slot' || tool === 'fort_bridge';
}

/** While picking a mirror half: the half under `point`, or null off the map. */
export const mirrorHalfAt = (session: EditorSession | null, point: Vec3 | undefined): MirrorKeep | null => {
  if (!session || !point) return null;
  const { sizeX, sizeZ } = session.grid;
  if (point.x < 0 || point.x > sizeX || point.z < 0 || point.z > sizeZ) return null;
  return point.x < sizeX / 2 ? 'low' : 'high';
};

export const intersectHorizontalPlane = (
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

const editableOrNull = (session: EditorSession, hit: PlacementRayHit): PlacementRayHit | null => {
  const v = hit.voxel ?? hit.point;
  return session.isEditableVoxelCoord(v.x, v.y, v.z) ? hit : null;
};

export const raycastEditorFromNdc = (
  session: EditorSession | null,
  camera: THREE.Camera,
  ndcX: number,
  ndcY: number,
  maxDist: number,
  allowSeaFallback: boolean,
  flattenY: number | null,
): PlacementRayHit | null => {
  if (!session) return null;
  pointerNdc.set(ndcX, ndcY);
  raycaster.setFromCamera(pointerNdc, camera);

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

  if (session.grid.strip) return session.planeHit(origin, dir);

  // A cube drag stays on the plane of its first click and never falls back to the surface
  if (session.strokePlaneLocked) {
    const planeHit = session.strokePlaneHit(origin, dir, maxDist);
    return planeHit ? editableOrNull(session, planeHit) : null;
  }

  // Locked horizontal plane while actively dragging Flatten
  if (session.tool === 'flatten' && flattenY !== null) {
    return intersectHorizontalPlane(origin, dir, flattenY, session.grid, true, maxDist);
  }

  const voxelHit = raycastVoxels(session.aimGrid, origin, dir, maxDist);

  // Blank Ocean / submerged seabed fallback: project onto y = Math.floor(waterLevel)
  if (allowSeaFallback && (!voxelHit.hit || voxelHit.point.y < session.waterLevel)) {
    const seaHit = intersectHorizontalPlane(
      origin,
      dir,
      Math.floor(session.waterLevel),
      session.grid,
      false,
      maxDist,
    );
    if (seaHit) {
      return editableOrNull(session, seaHit);
    }
  }

  return voxelHit.hit
    ? editableOrNull(session, { point: voxelHit.point, normal: voxelHit.normal, voxel: voxelHit.voxel })
    : null;
};

export const raycastEditorCursor = (
  session: EditorSession | null,
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  flattenY: number | null,
): PlacementRayHit | null => {
  if (!session) return null;
  const rect = canvas.getBoundingClientRect();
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
    session.tool === 'add' ||
    session.tool === 'box' ||
    isStampTool(session.tool) ||
    session.mirrorPicking ||
    isHillTool(session.tool) ||
    session.tool === 'flatten';
  return raycastEditorFromNdc(session, camera, ndcX, ndcY, EDITOR_RAY_MAX_DIST, supportsSeaLevelPlane, flattenY);
};

/** The Spawn pin drawn under the pointer (Tabletop orbit only). */
export const drawnEditorPin = (
  session: EditorSession | null,
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
  renderer: EditorRenderer,
  creativeFly: boolean,
  clientX: number,
  clientY: number,
  hit: PlacementRayHit | null,
) => {
  if (!session || creativeFly) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const eye = camera.position;
  const id = renderer.pickSpawnPin(
    camera,
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
    hit && !hit.fromSeaPlane
      ? Math.hypot(hit.point.x - eye.x, hit.point.y - eye.y, hit.point.z - eye.z) + 0.5
      : Infinity,
  );
  return session.spawns.find((pin) => pin.id === id) ?? null;
};

export const raycastEditorCenter = (
  session: EditorSession | null,
  camera: THREE.Camera,
  flattenY: number | null,
): PlacementRayHit | null => {
  if (!session) return null;
  const maxDist = session.singleBlock ? CREATIVE_BLOCK_REACH : CREATIVE_BRUSH_REACH;
  const supportsSeaLevelPlane =
    session.tool === 'add' ||
    session.tool === 'carve' ||
    session.tool === 'box' ||
    isHillTool(session.tool) ||
    session.tool === 'flatten';
  return raycastEditorFromNdc(session, camera, 0, 0, maxDist, supportsSeaLevelPlane, flattenY);
};

export const computeBlockTargets = (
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

export const getEditorCameraDir = (camera: THREE.Camera): Vec3 => {
  camera.getWorldDirection(tmpCameraDir);
  return { x: tmpCameraDir.x, y: tmpCameraDir.y, z: tmpCameraDir.z };
};

export const computeEditorTunnelDir = (session: EditorSession, camera: THREE.Camera, hitNormal: Vec3): Vec3 => {
  const camDir = getEditorCameraDir(camera);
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
