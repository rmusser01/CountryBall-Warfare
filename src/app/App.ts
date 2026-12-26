// What the app is made of. main.ts builds the one App and fills it in before the first frame;
// modules read `app.x` when they are called, not when they are built.
import * as THREE from 'three';
import { clamp } from '../sim/core/math';
import type { SoundEngine } from '../audio/SoundEngine';
import type { DioramaScene } from '../render/DioramaScene';
import type { EditorRenderer } from '../render/EditorRenderer';
import type { EffectsRenderer } from '../render/EffectsRenderer';
import type { FortRenderer } from '../render/FortRenderer';
import type { GraveField } from '../render/GraveField';
import type { HybridCamera } from '../render/HybridCamera';
import type { RenderInterpolator } from '../render/RenderInterpolator';
import type { ShotGhost } from '../render/ShotGhost';
import type { Vec3 } from '../sim/game/Types';
import type { CountryLibrary } from '../storage/CountryLibrary';
import type { EditorDraftStore } from '../storage/EditorDraftStore';
import type { MapLibrary } from '../storage/MapLibrary';
import type { ObjectLibrary } from '../storage/ObjectLibrary';
import type { TeamLibrary } from '../storage/TeamLibrary';
import type { EditorOverlay } from '../ui/EditorOverlay';
import type { EndOverlay } from '../ui/EndOverlay';
import type { LobbyOverlay } from '../ui/LobbyOverlay';
import type { MatchHud } from '../ui/MatchHud';
import type { PracticePanel } from '../ui/PracticePanel';
import type { RadarOverlay } from '../ui/RadarOverlay';
import type { SetupOverlay } from '../ui/SetupOverlay';
import type { SpeechBubbles } from '../ui/SpeechBubbles';
import type { EditorFiles } from './EditorFiles';
import type { EditorMode } from './EditorMode';
import type { MapChoice } from './MapChoice';
import type { MatchScene } from './MatchScene';
import type { Modes } from './Modes';
import type { NetBanner } from './NetBanner';
import type { OnlineLobby } from './OnlineLobby';
import type { Placement } from './Placement';
import type { PlayerControls } from './PlayerControls';
import type { SetupPreview } from './SetupPreview';

export interface App {
  // long-lived parts, unchanged classes
  diorama: DioramaScene;
  effects: EffectsRenderer;
  fortRenderer: FortRenderer;
  graveField: GraveField;
  shotGhost: ShotGhost;
  editorRenderer: EditorRenderer;
  camera: HybridCamera;
  sound: SoundEngine;
  speechBubbles: SpeechBubbles;
  radarOverlay: RadarOverlay;
  renderInterp: RenderInterpolator;
  mapLibrary: MapLibrary;
  teamLibrary: TeamLibrary;
  countryLibrary: CountryLibrary;
  objectLibrary: ObjectLibrary;
  draftStore: EditorDraftStore;
  setupOverlay: SetupOverlay;
  lobbyOverlay: LobbyOverlay;
  editorOverlay: EditorOverlay;
  matchHud: MatchHud;
  endOverlay: EndOverlay;
  practicePanel: PracticePanel;
  // modules
  banner: NetBanner;
  mapChoice: MapChoice;
  pointer: Pointer;
  drag: DragState;
  controls: PlayerControls;
  setupPreview: SetupPreview;
  editor: EditorMode;
  editorFiles: EditorFiles;
  placement: Placement;
  matchScene: MatchScene;
  lobby: OnlineLobby;
  modes: Modes;
  /** Seconds of frames so far: what idle animations run on. */
  elapsedTime(): number;
}

export type AppMode = 'setup' | 'lobby' | 'editor' | 'match';

export type PlacementMode =
  | 'airstrike'
  | 'napalm_strike'
  | 'super_strike'
  | 'homing'
  | 'teleport'
  | 'girder'
  | null;

/** A press that moved no further than this is a click, not a drag. */
export const PLACEMENT_CLICK_DRAG_PX = 6;

/** Where a pointer ray landed on the map. */
export interface PlacementRayHit {
  point: Vec3;
  normal: Vec3;
  voxel?: Vec3;
  fromSeaPlane?: boolean;
}

/** How far a pointer ray reaches when it picks a spot on the map. */
export const PLACEMENT_RAY_MAX_DIST = 420;

/** Where the mouse was last seen, and whether it is over the canvas. */
export class Pointer {
  at: { x: number; y: number } | null = null;
  over = false;
}

/** The pointer button held down and how far it has moved. */
export interface DragState {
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

export const raycaster = new THREE.Raycaster();
export const pointerNdc = new THREE.Vector2();

/** The camera ray under the pointer (the box preview may be dragged off the terrain). */
export function pointerRay(diorama: DioramaScene, clientX: number, clientY: number): { origin: Vec3; dir: Vec3 } | null {
  const rect = diorama.canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  pointerNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointerNdc, diorama.camera);
  const { origin, direction } = raycaster.ray;
  return { origin: { x: origin.x, y: origin.y, z: origin.z }, dir: { x: direction.x, y: direction.y, z: direction.z } };
}

/** A wheel event's delta in pixels: some systems report lines or pages. */
export function wheelPixels(e: WheelEvent, delta: number): number {
  return delta * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
}

/** How far that zooms. A trackpad pinch (ctrlKey) sends finer deltas than a wheel or a two-finger scroll. */
export function wheelZoomStep(pixels: number, pinch: boolean): number {
  return clamp(pixels * (pinch ? 0.28 : 0.06), -16, 16);
}

/** Whether the keys belong to a text field right now. */
export function isEditableElementFocused(target: EventTarget | null): boolean {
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
