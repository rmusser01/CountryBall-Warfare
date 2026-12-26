import * as THREE from 'three';
import {
  GRID_X,
  GRID_Y,
  GRID_Z,
  UNIT_COLLISION_RADIUS,
  type MatchView,
  type TurnPhase,
  type Vec3,
} from '../sim/game/Types';
import { raycastVoxels } from '../sim/physics/VoxelRaycast';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';

export type CameraMode = 'tabletop' | 'behind' | 'fps' | 'side';

export interface CameraUpdateResult {
  activeUnitOpacity: number;
  hideActiveIndicators: boolean;
  fpsActive: boolean;
}

const DEFAULT_SETUP_DISTANCE = 92;
const SETUP_PITCH = (34 * Math.PI) / 180;
const SETUP_ORBIT_SPEED = 0.14;

const DEFAULT_YAW = 0.65;
const DEFAULT_PITCH = 0.58;
const DEFAULT_DISTANCE = 24;
const MIN_DISTANCE = 16;
const DEFAULT_MAX_DISTANCE = 135;
const MIN_PITCH = 0.18;
const MAX_PITCH = 1.38;
const SIGHT_PITCH_STEP = 0.1;
const SIGHT_BALL_TOP = 1.0;
const LOOK_PITCH_LIMIT = 1.5; // past the steepest aim (85°), short of straight up
const LOOK_EASE_RATE = 12;

/**
 * Smallest extra pitch (steps of SIGHT_PITCH_STEP, up to MAX_PITCH) at which the ball's own orbit eye
 * sees the ball top through the voxels; null when none does (the caller then asks for the roof cutaway).
 */
function sightPitch(
  grid: VoxelGrid,
  ball: Vec3,
  yaw: number,
  pitch: number,
  distance: number,
): number | null {
  const from = { x: ball.x, y: ball.y + SIGHT_BALL_TOP, z: ball.z };
  for (let k = 0; pitch + k * SIGHT_PITCH_STEP <= MAX_PITCH + 1e-9; k++) {
    const p = pitch + k * SIGHT_PITCH_STEP;
    const dir = {
      x: Math.sin(yaw) * Math.cos(p) * distance,
      y: Math.sin(p) * distance - SIGHT_BALL_TOP,
      z: Math.cos(yaw) * Math.cos(p) * distance,
    };
    if (!raycastVoxels(grid, from, dir, Math.hypot(dir.x, dir.y, dir.z)).hit) {
      return k * SIGHT_PITCH_STEP;
    }
  }
  return null;
}

const ORBIT_SENSITIVITY = 0.006;
const PAN_SENSITIVITY = 0.0016;

const BEHIND_ARM_DIST = 11.0;
const BEHIND_OCCLUSION_PADDING = 0.6;
const BEHIND_MIN_DIST = 2.4;
const BEHIND_FADE_THRESHOLD = 3.0;
const BEHIND_FADE_OPACITY = 0.35;

const BEHIND_SIGHT_STEP = 0.05;
const BEHIND_SIGHT_EASE = 12;
const BEHIND_ROPE_EASE = 15;

/** Level editor: travel over which the pivot takes up most of a change in ground height. */
const GROUND_FOLLOW_BLOCKS = 8;

/** The behind view's arm at this height angle: its direction, and its length up to the first wall. */
function behindArm(grid: VoxelGrid, pivot: Vec3, yaw: number, elev: number): { dir: Vec3; dist: number } {
  const dir = {
    x: -Math.sin(yaw) * Math.cos(elev),
    y: Math.sin(elev),
    z: -Math.cos(yaw) * Math.cos(elev),
  };
  const hit = raycastVoxels(grid, pivot, dir, BEHIND_ARM_DIST);
  const dist = hit.hit
    ? clamp(hit.distance - BEHIND_OCCLUSION_PADDING, BEHIND_MIN_DIST, BEHIND_ARM_DIST)
    : BEHIND_ARM_DIST;
  return { dir, dist };
}

/**
 * How far to raise the behind view so that the ground behind the ball does not hide it; 0 when nothing helps.
 * `lift` is how far it is raised now: it comes down only as far as the ball stays in sight on the way.
 * It works in fixed heights, so the view holds still while the aim moves `elev`, and stays one step above the
 * lowest that will do, so that a view still easing up is not just too low all the time.
 */
function behindSightLift(grid: VoxelGrid, ball: Vec3, pivot: Vec3, yaw: number, elev: number, lift: number): number {
  const shows = (e: number): boolean => {
    const { dir, dist } = behindArm(grid, pivot, yaw, e);
    const toEye = {
      x: pivot.x + dir.x * dist - ball.x,
      y: pivot.y + dir.y * dist - ball.y,
      z: pivot.z + dir.z * dist - ball.z,
    };
    return !raycastVoxels(grid, ball, toEye, Math.hypot(toEye.x, toEye.y, toEye.z)).hit;
  };
  const step = BEHIND_SIGHT_STEP;
  if (lift < step && shows(elev)) return 0;
  const lowest = Math.floor(elev / step) + 1;
  let k = Math.max(lowest, Math.ceil((elev + lift) / step));
  if (shows(k * step)) {
    while (k > lowest && shows((k - 1) * step)) k--;
    if (k === lowest && shows(elev)) return 0;
  } else {
    if (shows(elev)) return 0;
    do k++; while (k * step <= MAX_PITCH && !shows(k * step));
    if (k * step > MAX_PITCH) return 0;
  }
  return (shows((k + 1) * step) ? k + 1 : k) * step - elev;
}

const DEFAULT_FOV = 44;
/** Editor cursor reach: past the far corner of a Large map framed in a narrow window. */
export const EDITOR_RAY_MAX_DIST = 2000;
const FPS_DEFAULT_FOV = 55;
const FPS_MIN_FOV = 28;
const FPS_MAX_FOV = 65;
/** Sniper scope: times the plain first-person view. */
const SCOPE_START = 4;
const SCOPE_MAX = 8;
const SCOPE_ZOOM_RATE = 0.05; // a wheel notch is ~6: about 1.35x
/** The scope stays on the hit this long after the shot, then the earlier view comes back. */
const SCOPE_AFTER_SHOT = 0.7;
const FPS_EYE_OFFSET_Y = 0.35;
const HUSSAR_CHASE_FOV = 68;
const HUSSAR_CHASE_BACK_DIST = 9.0;
const HUSSAR_CHASE_UP_OFFSET = 3.5;
const HUSSAR_CHASE_LOOK_AHEAD = 10.0;
const HUSSAR_CHASE_OCCLUSION_PADDING = 0.6;
const HUSSAR_CHASE_WATER_CLEARANCE = 1.5;
const EDITOR_FLY_FOV = 68;
const EDITOR_FLY_LOOK_SENS = 0.0024;
const EDITOR_FLY_PITCH_LIMIT = (88 * Math.PI) / 180;
const EDITOR_FLY_SPEED = 26;
const EDITOR_FLY_FAST_MULT = 2.2;
const EDITOR_FLY_MARGIN = 16;

// Side View: a narrow-FOV perspective camera square in front of the strip (nearly flat, no orthographic camera)
const SIDE_FOV = 24;
const SIDE_HALF_TAN = Math.tan((SIDE_FOV * Math.PI) / 360);
const SIDE_MIN_VIEW_WIDTH = 24; // blocks across the screen at full zoom-in
const SIDE_DEFAULT_DISTANCE = 80; // ~60 blocks across at 16:9
const SIDE_EDGE_MARGIN = 2; // blocks the view may show past either strip end
const SIDE_VIEW_FLOOR = -2;
const SIDE_VIEW_HEADROOM = 16; // blocks of sky above the strip top the view may reach
const SIDE_HOP_SLACK = 3; // a jump peaks ~2.9 blocks up: the camera height ignores it
const SIDE_KEEP_IN_FRAME = 0.7; // the followed point never lags past this share of the view's half-extent
const SIDE_SHOT_FIT = 1.2; // zoom out until a shot is at most this many half-heights above the ground under it
const SIDE_PAN_SENSITIVITY = 0.0005;
const ZOOM_RATE = 0.02; // a wheel notch is ~7.2: about 15%
// Where the ball and the rope's point are brought to, as shares of the view's half-extent from its centre:
// just inside the part clear of the timer above (0.65), the weapon bar below (0.6) and the sides (0.85).
const SIDE_ROPE_TOP = 0.62;
const SIDE_ROPE_BOTTOM = 0.57;
const SIDE_ROPE_SIDE = 0.82;
const SIDE_ROPE_RATE = 5;

// world units the ball must move from where it stood at the pan to re-engage follow
const FOLLOW_REENGAGE_DIST = 0.25;
const EXPLOSION_HOLD_DURATION = 0.8;
const OWN_HIT_HOLD_DURATION = 1.5; // your own shot: longer, but moving ends it
// When what the view follows jumps further than this (another ball, a crate, a far explosion), it sets off gently
const GLIDE_MIN_JUMP = 6;
const GLIDE_MIN_SPEED = 400; // blocks a second: the fastest shell, fast-forwarded, is still followed closely
const GLIDE_SECONDS = 0.6; // and is up to speed after this long

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Keeps a view centred at `v`, `half` wide each way, inside [lo, hi]; centres it when the view is wider. */
function clampView(v: number, lo: number, hi: number, half: number): number {
  return hi - lo <= 2 * half ? (lo + hi) * 0.5 : clamp(v, lo + half, hi - half);
}

/**
 * The view centre nearest `v` with both `ball` and `point` no further than `below` under it and `above`
 * over it (along either axis). When both can't fit, the ball stays in and the view leans to the point.
 */
function fitBoth(v: number, ball: number, point: number, below: number, above: number): number {
  const lo = Math.max(ball, point) - above;
  const hi = Math.min(ball, point) + below;
  return lo <= hi ? clamp(v, lo, hi) : clamp(point, ball - above, ball + below);
}

function wrapAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export interface OrbitView {
  target: Vec3;
  yaw: number;
  pitch: number;
  distance: number;
}

/**
 * Hybrid camera rig supporting:
 * 1. Setup Preview turntable orbit around (64, 14, 64)
 * 2. Tabletop Orbit (default) that follows the active ball (a pan holds until your ball moves on your turn) & manual orbit/pan/zoom
 * 3. Behind-the-Ball Aim ([C] toggle) with padded voxel occlusion raycast & <3.0 opacity fade
 * 4. Automatic Action Follow-Cam during RESOLVING / CRATE_DROP with explosion hold & trauma shake
 * 5. Side View ('side', via setSideBoard): square in front of a strip, the only mode while the strip is the board
 *
 * Free look (main.ts locks the pointer) turns any 3D view with the bare mouse and never touches the aim.
 */
export class HybridCamera {
  mode: CameraMode = 'tabletop';
  /** The mouse turns the view with no button held. */
  freeLook = false;

  private lastNonFpsMode: 'tabletop' | 'behind' = 'tabletop';
  private fpsFov = FPS_DEFAULT_FOV;
  /** Sniper scope magnification while it is open, else null. */
  private scope: number | null = null;
  private scopeHold = 0;
  private setupPreview = false;
  private setupYaw = DEFAULT_YAW;

  private yaw = DEFAULT_YAW;
  /** Where `followGround` last looked at the ground, and the pivot height it is easing to. */
  private groundPivot: Vec3 | null = null;
  private pitch = DEFAULT_PITCH;
  private distance = DEFAULT_DISTANCE;
  private target: Vec3 = { x: GRID_X * 0.5, y: 14, z: GRID_Z * 0.5 };

  private boardSizeX = GRID_X;
  private boardSizeY = GRID_Y;
  private boardSizeZ = GRID_Z;
  private minDistance = MIN_DISTANCE;
  private maxDistance = DEFAULT_MAX_DISTANCE;
  private setupDistance = DEFAULT_SETUP_DISTANCE;
  /** Side View: `distance` runs from the camera to the strip's mid-plane; limits follow the screen shape. */
  private sidePlaneZ = 0;
  private sideMinDistance = MIN_DISTANCE;
  private sideMaxDistance = DEFAULT_MAX_DISTANCE;
  private sideInset = 0;
  /** Side View: the rope's anchor or ring, and what showing it adds to the player's own zoom and view. */
  private ropePoint: Vec3 | null = null;
  private sideWiden = 0;
  private sideShift = { x: 0, y: 0 };

  private lastActiveUnitId: string | null = null;
  private lastPhase: TurnPhase | null = null;
  private userControlledThisTurn = false;
  /** A weapon is waiting for a picked target: never re-follow the active ball. */
  private freeTarget = false;
  /** Side View: following just resumed from a far pan, so the keep-in-frame clamp waits until it is back. */
  private sideReturning = false;
  private panAnchor: Vec3 | null = null;

  private behindDist = BEHIND_ARM_DIST;
  private behindLift = 0; // raised this far to see the ball over the ground behind it
  private behindElev = 0; // the height it was raised from
  private wasBehindMode = false;
  /** Free look in the behind and first-person views: how far the view is turned from the aim. */
  private lookYaw = 0;
  private lookPitch = 0;
  private lookAhead = 1; // behind view: 1 looks over the ball, 0 at the ball (free look)
  private lookHeld = false; // turned this frame, so it does not ease back yet
  private viewRidesAim = false; // the last frame was drawn from one of those two views
  private wasHussarChase = false;
  private chaseEyePos: Vec3 = { x: 0, y: 0, z: 0 };

  private lastActionFocus: Vec3 | null = null;
  private hadActionObject = false;
  private explosionHoldTimer = 0;
  /** Where your ball stood when your shot landed, while the view stays on the hit. */
  private ownHitFrom: Vec3 | null = null;
  private followed: Vec3 | null = null; // what the view went after last frame
  private glide = 1; // 0 just setting off for somewhere else, 1 up to speed
  private preBarrageDistance: number | null = null;

  private shakeTrauma = 0;
  private shakeClock = 0;
  private cameraForwardYaw = wrapAngle(DEFAULT_YAW + Math.PI);

  private editorFlyActive = false;
  private flyPos: Vec3 = { x: GRID_X * 0.5, y: 32, z: GRID_Z * 0.5 + 32 };
  private flyYaw = Math.PI;
  private flyPitch = -0.35;

  private orbitLift = 0;
  private sightLift = 0;
  /** True when no orbit pitch can see the visible active ball (a deep roofless shaft): main.ts then enables the roof cutaway. */
  sightBlocked = false;

  private readonly tmpLookDir = new THREE.Vector3();

  setSetupPreview(enabled: boolean): void {
    this.setupPreview = enabled;
  }

  /** Updates dynamic board dimensions and orbit/zoom distance limits for 128/192/256 maps. */
  setBoardSize(
    sizeX: number,
    sizeY: number,
    sizeZ: number,
    maxOrbitDistance?: number,
    setupOrbitDistance?: number,
  ): void {
    if (this.mode === 'side') this.mode = this.lastNonFpsMode; // a new board ends Side View
    this.boardSizeX = sizeX;
    this.boardSizeY = sizeY;
    this.boardSizeZ = sizeZ;
    const scale = Math.max(sizeX, sizeZ) / GRID_X;
    this.maxDistance = maxOrbitDistance ?? Math.round(DEFAULT_MAX_DISTANCE * scale);
    this.setupDistance = setupOrbitDistance ?? Math.round(DEFAULT_SETUP_DISTANCE * scale);
    this.distance = clamp(this.distance, this.minDistance, this.maxDistance);
    this.preBarrageDistance = null;
    this.target.x = clamp(this.target.x, 0, this.boardSizeX);
    this.target.y = clamp(this.target.y, 2, Math.max(8, this.boardSizeY - 8));
    this.target.z = clamp(this.target.z, 0, this.boardSizeZ);
  }

  /**
   * Enters Side View on a strip `sizeX` × `sizeY`, `2 * planeZ` deep: the camera sits on the +z side looking
   * toward −z (yaw π, screen-right is +x). The other modes are refused until the next `setBoardSize`.
   */
  setSideBoard(sizeX: number, sizeY: number, planeZ: number): void {
    this.boardSizeX = sizeX;
    this.boardSizeY = sizeY;
    this.boardSizeZ = planeZ * 2;
    this.sidePlaneZ = planeZ;
    this.mode = 'side';
    this.cameraForwardYaw = Math.PI;
    this.distance = SIDE_DEFAULT_DISTANCE;
    this.preBarrageDistance = null;
    this.ropePoint = null;
    this.sideWiden = 0;
    this.sideShift = { x: 0, y: 0 };
    this.target = { x: sizeX * 0.5, y: clamp(this.target.y, 2, sizeY), z: planeZ };
    this.sideMaxDistance = Infinity; // a new board: nothing is zoomed all the way out yet
    this.setSideAspect(16 / 9);
  }

  /** Share of the screen's left edge a panel covers: the zoomed-out strip is fitted beside it. */
  setSideInset(share: number): void {
    this.sideInset = clamp(share || 0, 0, 0.4);
  }

  /** Side View: a point to keep on screen with your ball (the rope's anchor or ring), or null. */
  setRopePoint(point: Vec3 | null): void {
    this.ropePoint = point;
  }

  /** Side zoom limits for a screen shape: ~24 blocks across zoomed in, both strip ends (sea included) zoomed out. */
  private setSideAspect(aspect: number): void {
    const allTheWayOut = this.distance >= this.sideMaxDistance; // stays so in the new shape
    const halfWidthPerDist = SIDE_HALF_TAN * aspect;
    this.sideMinDistance = (SIDE_MIN_VIEW_WIDTH * 0.5) / halfWidthPerDist;
    // the strip's front face is planeZ nearer the camera than its mid-plane, and shows widest
    this.sideMaxDistance =
      (this.boardSizeX * 0.5 + SIDE_EDGE_MARGIN) / (halfWidthPerDist * (1 - this.sideInset)) + this.sidePlaneZ;
    this.distance = allTheWayOut
      ? this.sideMaxDistance
      : clamp(this.distance, this.sideMinDistance, this.sideMaxDistance);
  }

  /** Sets the minimum tabletop orbit distance (clamped to `[8 .. 40]`, e.g. `14` for Editor mode). */
  setMinDistance(minDist: number): void {
    if (!Number.isFinite(minDist)) return;
    this.minDistance = clamp(minDist, 8, 40);
    this.distance = clamp(this.distance, this.minDistance, this.maxDistance);
  }

  /** Enables or disables Minecraft Creative free-fly camera mode for the Level Editor. */
  setEditorFlyMode(enabled: boolean, grid?: VoxelGrid): void {
    if (enabled === this.editorFlyActive) return;

    if (enabled) {
      // Start 12 voxels from the pivot toward the orbit camera, 6 up, at least 4 above the ground there.
      const x = this.target.x + Math.sin(this.yaw) * 12;
      const z = this.target.z + Math.cos(this.yaw) * 12;
      let y = this.target.y + 6;
      if (grid) y = Math.max(y, grid.getSurfaceY(x, z) + 4);
      this.flyPos = { x, y, z };
      this.flyYaw = wrapAngle(this.yaw + Math.PI);
      this.flyPitch = clamp(-Math.atan2(y - this.target.y, 12), -EDITOR_FLY_PITCH_LIMIT, EDITOR_FLY_PITCH_LIMIT);
      this.editorFlyActive = true;
    } else {
      // Sync Tabletop Orbit smoothly ~24 voxels ahead of current fly position
      const cosP = Math.cos(this.flyPitch);
      const lookX = Math.sin(this.flyYaw) * cosP;
      const lookY = Math.sin(this.flyPitch);
      const lookZ = Math.cos(this.flyYaw) * cosP;
      const focusDist = 24;
      this.target = {
        x: clamp(this.flyPos.x + lookX * focusDist, 0, this.boardSizeX),
        y: clamp(this.flyPos.y + lookY * focusDist, 2, Math.max(12, this.boardSizeY - 4)),
        z: clamp(this.flyPos.z + lookZ * focusDist, 0, this.boardSizeZ),
      };
      this.yaw = wrapAngle(this.flyYaw + Math.PI);
      this.pitch = clamp(-this.flyPitch, MIN_PITCH, MAX_PITCH);
      this.distance = clamp(
        Math.hypot(
          this.flyPos.x - this.target.x,
          this.flyPos.y - this.target.y,
          this.flyPos.z - this.target.z,
        ),
        this.minDistance,
        this.maxDistance,
      );
      this.editorFlyActive = false;
    }
  }

  isEditorFlyMode(): boolean {
    return this.editorFlyActive;
  }

  getEditorFlyPosition(): Vec3 {
    return { x: this.flyPos.x, y: this.flyPos.y, z: this.flyPos.z };
  }

  /** Applies mouse-look deltas in Creative Fly mode (clamped ±88° pitch). */
  lookEditorFly(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.flyYaw = wrapAngle(this.flyYaw - dx * EDITOR_FLY_LOOK_SENS);
    this.flyPitch = clamp(
      this.flyPitch - dy * EDITOR_FLY_LOOK_SENS,
      -EDITOR_FLY_PITCH_LIMIT,
      EDITOR_FLY_PITCH_LIMIT,
    );
  }

  /** Flies relative to look yaw (`forward`/`right`) and pure world Y (`vertical`: Space/Shift). */
  moveEditorFly(forward: number, right: number, vertical: number, fast: boolean, dt: number): void {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    const speed = EDITOR_FLY_SPEED * (fast ? EDITOR_FLY_FAST_MULT : 1);
    const sinY = Math.sin(this.flyYaw);
    const cosY = Math.cos(this.flyYaw);

    let mx = sinY * forward - cosY * right;
    let mz = cosY * forward + sinY * right;
    const horizLen = Math.hypot(mx, mz);
    if (horizLen > 1) {
      mx /= horizLen;
      mz /= horizLen;
    }

    this.flyPos.x = clamp(
      this.flyPos.x + mx * speed * safeDt,
      -EDITOR_FLY_MARGIN,
      this.boardSizeX + EDITOR_FLY_MARGIN,
    );
    this.flyPos.y = clamp(
      this.flyPos.y + vertical * speed * safeDt,
      2,
      this.boardSizeY + 32,
    );
    this.flyPos.z = clamp(
      this.flyPos.z + mz * speed * safeDt,
      -EDITOR_FLY_MARGIN,
      this.boardSizeZ + EDITOR_FLY_MARGIN,
    );
  }

  toggleMode(): CameraMode {
    if (this.mode === 'side') return this.mode;
    if (this.mode === 'tabletop') {
      this.mode = 'behind';
      this.lastNonFpsMode = 'behind';
      this.wasBehindMode = false;
    } else if (this.mode === 'behind') {
      this.mode = 'fps';
      this.fpsFov = FPS_DEFAULT_FOV;
    } else {
      this.mode = 'tabletop';
      this.lastNonFpsMode = 'tabletop';
    }
    return this.mode;
  }

  toggleFps(): CameraMode {
    if (this.mode === 'side') return this.mode;
    if (this.mode === 'fps') {
      this.mode = this.lastNonFpsMode;
      if (this.mode === 'behind') {
        this.wasBehindMode = false;
      }
    } else {
      this.lastNonFpsMode = this.mode;
      this.mode = 'fps';
      this.fpsFov = FPS_DEFAULT_FOV;
    }
    return this.mode;
  }

  exitFps(): CameraMode {
    if (this.mode === 'fps') {
      this.mode = this.lastNonFpsMode;
      if (this.mode === 'behind') {
        this.wasBehindMode = false;
      }
    }
    return this.mode;
  }

  /** Switches between the 3D modes; Side View is entered only by `setSideBoard` and left only by `setBoardSize`. */
  setMode(mode: CameraMode): void {
    if (this.mode === 'side' || mode === 'side') return;
    if (mode !== 'fps') {
      this.lastNonFpsMode = mode;
    } else {
      this.fpsFov = FPS_DEFAULT_FOV;
    }
    this.mode = mode;
    if (mode === 'behind') {
      this.wasBehindMode = false;
    }
  }

  recenter(target: Vec3): void {
    this.groundPivot = null;
    this.target = {
      x: clamp(target.x, 0, this.boardSizeX),
      y: clamp(target.y, 2, Math.max(8, this.boardSizeY - 8)),
      z: clamp(target.z, 0, this.boardSizeZ),
    };
    this.userControlledThisTurn = false;
    this.ownHitFrom = null;
  }

  /**
   * `recenter`, then back off until all four board corners are on screen, keeping yaw and pitch.
   * Raises the zoom limit to suit; `setBoardSize` resets it.
   */
  frameBoard(target: Vec3, aspect: number, fovDeg = DEFAULT_FOV): void {
    this.recenter(target);
    if (this.mode === 'side') {
      this.setSideAspect(aspect);
      this.distance = this.sideMaxDistance; // both strip ends on screen
      return;
    }
    const tanV = Math.tan((fovDeg * Math.PI) / 360);
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    let distance = 0;
    for (const x of [0, this.boardSizeX]) {
      for (const z of [0, this.boardSizeZ]) {
        const dx = x - this.target.x;
        const dz = z - this.target.z;
        const toEye = dx * sinY + dz * cosY;
        const across = Math.abs(dx * cosY - dz * sinY) / (tanV * aspect * 0.8);
        const upDown = (Math.abs(toEye) * Math.sin(this.pitch)) / (tanV * 0.9);
        distance = Math.max(distance, Math.max(across, upDown) + toEye * Math.cos(this.pitch));
      }
    }
    this.maxDistance = Math.max(this.maxDistance, distance);
    this.distance = Math.max(this.minDistance, distance);
  }

  /**
   * Restores default Tabletop Orbit framing (yaw, pitch, distance) when starting a fresh match.
   */
  resetOrbit(): void {
    this.yaw = DEFAULT_YAW;
    this.pitch = DEFAULT_PITCH;
    this.distance = clamp(DEFAULT_DISTANCE, this.minDistance, this.maxDistance);
    this.orbitLift = 0;
    this.sightLift = 0;
    this.preBarrageDistance = null;
    this.userControlledThisTurn = false;
  }

  /**
   * Orbit camera yaw & pitch using pointer drag pixel deltas (no Pointer Lock).
   */
  orbit(dx: number, dy: number): void {
    if (this.mode === 'side' || this.wasHussarChase) return; // the chase view would hide the turn until it lands
    this.yaw = wrapAngle(this.yaw - dx * ORBIT_SENSITIVITY);
    if (dy !== 0) {
      // fold the sight lift in so a vertical drag moves the view you see, not the hidden base pitch
      this.pitch = clamp(Math.min(MAX_PITCH, this.pitch + this.sightLift) + dy * ORBIT_SENSITIVITY, MIN_PITCH, MAX_PITCH);
      this.sightLift = 0;
    }
  }

  /** Free look by pointer deltas: circles the ball, or turns the behind and first-person views off the aim. */
  look(dx: number, dy: number): void {
    if (!this.viewRidesAim) {
      this.orbit(dx, dy);
      return;
    }
    this.lookYaw = wrapAngle(this.lookYaw - dx * ORBIT_SENSITIVITY);
    this.lookPitch -= dy * ORBIT_SENSITIVITY;
    this.lookHeld = true;
  }

  /** Turns the view by `angle` radians, left positive (Q/E), as `look` does. */
  turn(angle: number): void {
    this.look(-angle / ORBIT_SENSITIVITY, 0);
  }

  /** The view is riding a flying hussar, which steers it. */
  get isChasing(): boolean {
    return this.wasHussarChase;
  }

  /** Behind and first-person views, each frame: once nothing turns it, the view eases back to the aim. */
  private easeLook(dt: number): void {
    this.viewRidesAim = true;
    const keep = Math.exp(-LOOK_EASE_RATE * dt);
    if (!this.freeLook && !this.lookHeld) {
      this.lookYaw *= keep;
      this.lookPitch *= keep;
    }
    this.lookHeld = false;
    const ahead = this.freeLook ? 0 : 1;
    this.lookAhead = ahead + (this.lookAhead - ahead) * keep;
  }

  /**
   * Pan tabletop target on the XZ plane using pointer drag pixel deltas.
   */
  pan(dx: number, dy: number): void {
    if (this.mode === 'side') {
      // drag the strip: x along it, y up and down (update keeps the view inside the strip)
      const sideScale = this.distance * SIDE_PAN_SENSITIVITY;
      this.target.x = clamp(this.target.x - dx * sideScale, 0, this.boardSizeX);
      this.target.y = clamp(this.target.y + dy * sideScale, SIDE_VIEW_FLOOR, this.boardSizeY + SIDE_VIEW_HEADROOM);
      this.notePan();
      return;
    }
    const scale = this.distance * PAN_SENSITIVITY;
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);

    this.target.x = clamp(
      this.target.x - rightX * dx * scale + forwardX * dy * scale,
      0,
      this.boardSizeX,
    );
    this.target.z = clamp(
      this.target.z - rightZ * dx * scale + forwardZ * dy * scale,
      0,
      this.boardSizeZ,
    );
    this.notePan();
  }

  /**
   * Pan tabletop target directly in world XZ units, clamped to `[0 .. boardSizeX/Z]`.
   */
  panWorld(dx: number, dz: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
    this.target.x = clamp(this.target.x + dx, 0, this.boardSizeX);
    this.target.z = clamp(this.target.z + dz, 0, this.boardSizeZ);
    this.notePan();
  }

  /** The player slid the view: leave it there until the ball moves. */
  private notePan(): void {
    this.userControlledThisTurn = true;
    this.panAnchor = null;
    this.ownHitFrom = null;
  }

  /** While on, the camera never re-follows the active ball; turning it off follows again on the next update. */
  setFreeTarget(on: boolean): void {
    if (on === this.freeTarget) return;
    this.freeTarget = on;
    if (!on) {
      this.userControlledThisTurn = false;
      this.panAnchor = null;
      this.sideReturning = this.mode === 'side';
    }
  }

  private isLocalActingOrRetreat(engine: MatchView | null): boolean {
    return engine !== null && engine.isLocalPlayerControllingTurn() && (engine.phase === 'ACTING' || engine.phase === 'RETREAT');
  }

  getOrbitView(): OrbitView {
    return { target: { ...this.target }, yaw: this.yaw, pitch: this.pitch, distance: this.distance };
  }

  setOrbitView(view: OrbitView): void {
    this.groundPivot = null;
    this.target = {
      x: clamp(view.target.x, 0, this.boardSizeX),
      y: clamp(view.target.y, 2, Math.max(8, this.boardSizeY - 8)),
      z: clamp(view.target.z, 0, this.boardSizeZ),
    };
    this.yaw = view.yaw;
    this.pitch = view.pitch;
    this.distance = clamp(view.distance, this.minDistance, this.maxDistance);
    this.orbitLift = 0;
    this.sightLift = 0;
    this.userControlledThisTurn = false;
  }

  /** `setOrbitView` for a view saved earlier: a match resets the zoom limit, so raise it first. */
  restoreOrbitView(view: OrbitView): void {
    this.maxDistance = Math.max(this.maxDistance, view.distance);
    this.setOrbitView(view);
  }

  getTarget(): Vec3 {
    return { ...this.target };
  }

  /**
   * Eases the pivot height toward the ground (or water) as the view travels over the map. Only travel
   * counts: building or digging under a view that stays put must not move it.
   */
  followGround(grid: VoxelGrid, waterLevel: number, dt: number): void {
    const { x, y, z } = this.target;
    const pivot = (this.groundPivot ??= { x, y, z });
    const moved = Math.hypot(x - pivot.x, z - pivot.z);
    if (moved > 0) {
      const ground = Math.max(grid.getSurfaceY(x, z) + 1, waterLevel);
      pivot.y += (ground - pivot.y) * (1 - Math.exp(-moved / GROUND_FOLLOW_BLOCKS));
      pivot.x = x;
      pivot.z = z;
    }
    this.target.y += (pivot.y - y) * (1 - Math.exp(-6 * Math.min(dt, 0.1)));
  }

  /** Turns the orbit view square to the board: the nearest side first, then a quarter turn each time. */
  squareUp(): void {
    const quarter = Math.PI / 2;
    const nearest = Math.round(this.yaw / quarter) * quarter;
    const square = Math.abs(this.yaw - nearest) < 1e-6;
    this.yaw = wrapAngle(square ? nearest + quarter : nearest);
  }

  /** Multiplicative zoom that keeps `focus` fixed on screen; zooms about the pivot without one. */
  zoomToward(factor: number, focus: Vec3 | null): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const next = clamp(this.distance * factor, this.minDistance, this.maxDistance);
    const s = next / this.distance;
    this.distance = next;
    if (!focus) return;
    const oldY = this.target.y;
    this.target.x = clamp(focus.x + (this.target.x - focus.x) * s, 0, this.boardSizeX);
    this.target.y = clamp(focus.y + (this.target.y - focus.y) * s, 2, Math.max(8, this.boardSizeY - 8));
    this.target.z = clamp(focus.z + (this.target.z - focus.z) * s, 0, this.boardSizeZ);
    if (this.groundPivot) this.groundPivot.y += this.target.y - oldY; // or the view slides back after the zoom
  }

  /** WASD pan along the camera heading at a speed scaled by distance. */
  panByInput(forward: number, right: number, dt: number): void {
    if (this.mode === 'side') {
      const step = Math.max(8, 0.65 * this.distance * 0.5) * dt;
      const len = Math.max(1, Math.hypot(forward, right));
      this.target.x = clamp(this.target.x + (right / len) * step, 0, this.boardSizeX);
      this.target.y = clamp(
        this.target.y + (forward / len) * step,
        SIDE_VIEW_FLOOR,
        this.boardSizeY + SIDE_VIEW_HEADROOM,
      );
      this.notePan();
      return;
    }
    const sinY = Math.sin(this.cameraForwardYaw);
    const cosY = Math.cos(this.cameraForwardYaw);
    let dx = sinY * forward - cosY * right;
    let dz = cosY * forward + sinY * right;
    const len = Math.hypot(dx, dz);
    if (len > 1) {
      dx /= len;
      dz /= len;
    }
    const step = Math.max(8, 0.65 * this.distance) * dt;
    this.panWorld(dx * step, dz * step);
  }

  /**
   * Zoom by a share of the distance (positive zooms out, negative zooms in), so a notch feels the same near and far.
   */
  zoom(delta: number): void {
    if (!Number.isFinite(delta)) return;
    if (this.mode === 'fps') {
      if (this.scope !== null) {
        this.scope = clamp(this.scope * Math.exp(-delta * SCOPE_ZOOM_RATE), 1, SCOPE_MAX);
      } else {
        this.fpsFov = clamp(this.fpsFov + delta * 1.4, FPS_MIN_FOV, FPS_MAX_FOV);
      }
      return;
    }
    this.preBarrageDistance = null;
    if (this.mode === 'side') {
      const next = this.distance * Math.exp(delta * ZOOM_RATE);
      this.distance = clamp(next, this.sideMinDistance, this.sideMaxDistance);
      return;
    }
    this.distance = clamp(this.distance * Math.exp(delta * ZOOM_RATE), this.minDistance, this.maxDistance);
  }

  /** Sniper scope magnification, or null while it is closed. */
  get scopeZoom(): number | null {
    return this.scope;
  }

  /** Slows aiming to match the scope, so a drag covers the same stretch of screen at any zoom. */
  get aimScale(): number {
    return 1 / (this.scope ?? 1);
  }

  /** First person with the sniper in hand is its scope. */
  private updateScope(engine: MatchView, dt: number): void {
    const acting = this.mode === 'fps' && engine.phase === 'ACTING' && this.isLocalActingOrRetreat(engine);
    if (acting && engine.selectedWeapon === 'sniper' && engine.activeTool === null && !this.freeLook) {
      this.scope ??= SCOPE_START;
      this.scopeHold = SCOPE_AFTER_SHOT;
      return;
    }
    if (this.scope === null) return;
    if (!acting) {
      this.scopeHold -= dt;
      const fired = engine.isLocalPlayerControllingTurn() && (engine.phase === 'RETREAT' || engine.phase === 'RESOLVING');
      if (fired && this.mode === 'fps' && this.scopeHold > 0) return;
      this.exitFps(); // or the next turn would start zoomed in
    }
    this.scope = null;
  }

  getFpsFov(): number {
    return this.fpsFov;
  }

  /**
   * Add trauma-based camera screen shake (e.g. 0.4–1.2 for explosions).
   */
  addShake(intensity: number): void {
    if (intensity <= 0) return;
    this.shakeTrauma = Math.min(1.6, this.shakeTrauma + intensity);
  }

  /**
   * Optional hook to pin the Action Follow-Cam onto a specific explosion position for 0.8s.
   */
  focusExplosion(pos: Vec3): void {
    this.lastActionFocus = { x: pos.x, y: pos.y, z: pos.z };
    this.explosionHoldTimer = this.ownHitFrom ? OWN_HIT_HOLD_DURATION : EXPLOSION_HOLD_DURATION;
  }

  /** The share of the way to `focus` to cover this frame; a jump sets off gently instead of whipping over. */
  private followBlend(focus: Vec3, rate: number, dt: number): number {
    const last = this.followed;
    const jump = last ? Math.hypot(focus.x - last.x, focus.y - last.y, focus.z - last.z) : 0;
    if (jump > Math.max(GLIDE_MIN_JUMP, GLIDE_MIN_SPEED * dt)) {
      this.glide = 0;
      this.sideReturning = this.mode === 'side';
    }
    this.followed = { ...focus };
    this.glide = Math.min(1, this.glide + dt / GLIDE_SECONDS);
    return 1 - Math.exp(-rate * this.glide * dt);
  }

  /** Your retreat: the view stays with your shot until it has gone off, and a moment longer, or until you move. */
  private updateOwnHit(engine: MatchView): void {
    const ball = engine.getActiveUnit();
    if (engine.phase !== 'RETREAT' || !engine.isLocalPlayerControllingTurn() || !ball) {
      this.ownHitFrom = null;
      return;
    }
    if (this.lastPhase !== 'RETREAT') {
      // An instant shot follows nothing; in the behind and first-person views you already look at its hit
      const fromAbove = this.mode === 'tabletop' || this.mode === 'side';
      if (this.hadActionObject || (this.explosionHoldTimer > 0 && fromAbove)) {
        this.ownHitFrom = { ...ball.pos };
        this.userControlledThisTurn = false; // back to your ball afterwards, even if you slid the view before firing
        if (this.explosionHoldTimer > 0) this.explosionHoldTimer = OWN_HIT_HOLD_DURATION;
      }
      return;
    }
    if (!this.ownHitFrom) return;
    const { x, y, z } = this.ownHitFrom;
    const moved = Math.hypot(ball.pos.x - x, ball.pos.y - y, ball.pos.z - z) > FOLLOW_REENGAGE_DIST;
    if (moved) {
      this.explosionHoldTimer = 0;
      this.followed = { ...ball.pos }; // straight back, no gentle start
    }
    if (moved || (!this.hadActionObject && this.explosionHoldTimer <= 0)) this.ownHitFrom = null;
  }

  /**
   * Returns the camera's forward XZ heading angle (radians) where
   * forward = (sin(yaw), 0, cos(yaw)) for camera-relative WASD movement.
   */
  getCameraYaw(): number {
    return this.cameraForwardYaw;
  }

  update(
    camera: THREE.PerspectiveCamera,
    engine: MatchView | null,
    grid: VoxelGrid,
    dt: number,
  ): CameraUpdateResult {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    this.shakeClock += safeDt;
    const heldSightBlocked = this.sightBlocked; // only the Tabletop orbit branch below sets it again
    this.sightBlocked = false;
    this.viewRidesAim = false;

    // Auto-sync dynamic board bounds from grid if caller hasn't resized explicitly yet
    if (
      grid.sizeX !== this.boardSizeX ||
      grid.sizeY !== this.boardSizeY ||
      grid.sizeZ !== this.boardSizeZ
    ) {
      this.setBoardSize(grid.sizeX, grid.sizeY, grid.sizeZ);
    }

    // 1. Setup Preview turntable mode
    if (this.setupPreview) {
      this.wasBehindMode = false;
      this.wasHussarChase = false;
      this.applyCameraFov(camera, DEFAULT_FOV);
      this.setupYaw = wrapAngle(this.setupYaw + safeDt * SETUP_ORBIT_SPEED);
      const centerX = this.boardSizeX * 0.5;
      const centerY = 14 + (this.boardSizeY - GRID_Y) * 0.25;
      const centerZ = this.boardSizeZ * 0.5;
      const cosP = Math.cos(SETUP_PITCH);
      const camX = centerX + Math.sin(this.setupYaw) * cosP * this.setupDistance;
      const camY = centerY + Math.sin(SETUP_PITCH) * this.setupDistance;
      const camZ = centerZ + Math.cos(this.setupYaw) * cosP * this.setupDistance;

      camera.position.set(camX, camY, camZ);
      camera.lookAt(centerX, centerY, centerZ);
      this.updateCameraForwardYaw(camera);
      return { activeUnitOpacity: 1.0, hideActiveIndicators: false, fpsActive: false };
    }

    // 1b. Editor Minecraft Creative Free-Fly camera mode
    if (this.editorFlyActive && engine === null) {
      this.wasBehindMode = false;
      this.wasHussarChase = false;
      this.applyCameraFov(camera, EDITOR_FLY_FOV);
      const cosP = Math.cos(this.flyPitch);
      const lookX = this.flyPos.x + Math.sin(this.flyYaw) * cosP * 24;
      const lookY = this.flyPos.y + Math.sin(this.flyPitch) * 24;
      const lookZ = this.flyPos.z + Math.cos(this.flyYaw) * cosP * 24;
      camera.position.set(this.flyPos.x, this.flyPos.y, this.flyPos.z);
      camera.lookAt(lookX, lookY, lookZ);
      this.updateCameraForwardYaw(camera);
      return { activeUnitOpacity: 1.0, hideActiveIndicators: false, fpsActive: false };
    }

    // Track turn / active unit transitions
    if (engine) {
      const enteredTurnIntro = engine.phase === 'TURN_INTRO' && this.lastPhase !== 'TURN_INTRO';
      const activeUnitChanged = engine.activeUnitId !== this.lastActiveUnitId;
      if (enteredTurnIntro || activeUnitChanged) {
        this.userControlledThisTurn = false;
        this.lastActiveUnitId = engine.activeUnitId;
        this.lookYaw = this.lookPitch = 0;
      }
      this.updateOwnHit(engine);
      this.updateScope(engine, safeDt);
      this.lastPhase = engine.phase;

      // Re-follow once the ball is FOLLOW_REENGAGE_DIST from where it stood at the pan (any mode).
      const tracked = engine.getActiveUnit();
      if (
        this.userControlledThisTurn &&
        !this.freeTarget &&
        this.isLocalActingOrRetreat(engine) &&
        tracked?.alive
      ) {
        const a = this.panAnchor;
        if (!a) {
          this.panAnchor = { ...tracked.pos };
        } else if (
          Math.hypot(tracked.pos.x - a.x, tracked.pos.y - a.y, tracked.pos.z - a.z) >
          FOLLOW_REENGAGE_DIST
        ) {
          this.userControlledThisTurn = false;
          this.panAnchor = null;
        }
      } else {
        this.panAnchor = null;
      }
    }

    // Decay screen shake trauma
    let shakeOffsetX = 0;
    let shakeOffsetY = 0;
    let shakeOffsetZ = 0;
    if (this.shakeTrauma > 0) {
      const mag = this.shakeTrauma * this.shakeTrauma * 1.35;
      shakeOffsetX = Math.sin(this.shakeClock * 47.3) * mag;
      shakeOffsetY = Math.cos(this.shakeClock * 53.1) * mag * 0.85;
      shakeOffsetZ = Math.sin(this.shakeClock * 61.7 + 1.1) * mag;
      this.shakeTrauma = Math.max(0, this.shakeTrauma - safeDt * 2.2);
    }

    // 2. Action Follow-Cam (automatic during RESOLVING and CRATE_DROP)
    // Also while an opponent retreats from a live shot, so you still see it go off (and the hold after).
    const watchingRetreat =
      engine !== null &&
      engine.phase === 'RETREAT' &&
      !engine.isLocalPlayerControllingTurn() &&
      (this.hadActionObject ||
        this.explosionHoldTimer > 0 ||
        engine.projectiles.some((p) => p.weaponId !== 'dynamite'));
    const isActionPhase =
      engine !== null &&
      this.scope === null && // still looking at the hit through it
      (engine.phase === 'RESOLVING' ||
        engine.phase === 'CRATE_DROP' ||
        watchingRetreat ||
        this.ownHitFrom !== null);
    const barrageActive =
      isActionPhase &&
      engine !== null &&
      engine.activeDisasters.some((d) => d.phase !== 'done' && d.kind === 'meteor_barrage');

    const side = this.mode === 'side';
    if (side) this.setSideAspect(camera.aspect);
    const zoomMin = side ? this.sideMinDistance : this.minDistance;
    const zoomMax = side ? this.sideMaxDistance : this.maxDistance;

    if (barrageActive) {
      if (this.preBarrageDistance === null) {
        this.preBarrageDistance = this.distance;
      }
      const desiredDist = Math.min(
        zoomMax,
        Math.max(this.distance, side ? zoomMax : this.setupDistance * 0.95),
      );
      const distBlend = 1 - Math.exp(-3.5 * safeDt);
      this.distance += (desiredDist - this.distance) * distBlend;
    } else if (this.preBarrageDistance !== null && !(side && isActionPhase)) {
      const restoreTarget = clamp(this.preBarrageDistance, zoomMin, zoomMax);
      const distBlend = 1 - Math.exp(-3.5 * safeDt);
      this.distance += (restoreTarget - this.distance) * distBlend;
      if (Math.abs(this.distance - restoreTarget) <= 0.15) {
        this.distance = restoreTarget;
        this.preBarrageDistance = null;
      }
    }

    if (side) {
      return this.updateSide(camera, engine, grid, isActionPhase, safeDt, shakeOffsetX, shakeOffsetY);
    }

    if (isActionPhase && engine) {
      this.wasBehindMode = false;
      this.wasHussarChase = false;
      this.applyCameraFov(camera, DEFAULT_FOV);
      const focus = this.resolveActionFocus(engine, safeDt);
      if (focus) {
        const blend = this.followBlend(focus, 7.0, safeDt);
        const maxY = Math.max(8, this.boardSizeY - 8);
        this.target.x += (clamp(focus.x, 0, this.boardSizeX) - this.target.x) * blend;
        this.target.y += (clamp(focus.y, 2, maxY) - this.target.y) * blend;
        this.target.z += (clamp(focus.z, 0, this.boardSizeZ) - this.target.z) * blend;
      }

      this.applyOrbitTransform(camera, grid, shakeOffsetX, shakeOffsetY, shakeOffsetZ, safeDt);
      return { activeUnitOpacity: 1.0, hideActiveIndicators: false, fpsActive: false };
    }

    // Clear action tracking once outside action phases
    this.hadActionObject = false;
    this.explosionHoldTimer = Math.max(0, this.explosionHoldTimer - safeDt);

    const viewerTeam = engine ? engine.getViewerTeamIndex() : null;
    const controlled = engine ? engine.getControlledCritter() : null;
    const canSeeControlled =
      engine !== null &&
      controlled !== null &&
      (viewerTeam === null ||
        controlled.ownerTeamIndex === viewerTeam ||
        engine.fog.isPointVisible(viewerTeam, controlled.pos));

    // 2b. Controlled Critter Camera (Winged Hussar Chase Cam / Ground Critter Track)
    // Runs BEFORE fps/behind/tabletop and NEVER mutates this.mode.
    if (engine && controlled && canSeeControlled) {
      this.wasBehindMode = false;

      if (
        controlled.kind === 'hussar' &&
        controlled.flying &&
        (viewerTeam === null || controlled.ownerTeamIndex === viewerTeam)
      ) {
        const cosP = Math.cos(controlled.pitch);
        const fwd: Vec3 = {
          x: Math.sin(controlled.yaw) * cosP,
          y: Math.sin(controlled.pitch),
          z: Math.cos(controlled.yaw) * cosP,
        };
        const desiredEye: Vec3 = {
          x: controlled.pos.x - fwd.x * HUSSAR_CHASE_BACK_DIST,
          y: Math.max(
            engine.waterLevel + HUSSAR_CHASE_WATER_CLEARANCE,
            controlled.pos.y - fwd.y * HUSSAR_CHASE_BACK_DIST + HUSSAR_CHASE_UP_OFFSET,
          ),
          z: controlled.pos.z - fwd.z * HUSSAR_CHASE_BACK_DIST,
        };

        let targetEye = desiredEye;
        let occluded = false;
        const dx = desiredEye.x - controlled.pos.x;
        const dy = desiredEye.y - controlled.pos.y;
        const dz = desiredEye.z - controlled.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist > 1e-4) {
          const rayDir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
          const hit = raycastVoxels(grid, controlled.pos, rayDir, dist);
          if (hit.hit) {
            occluded = true;
            const safeDist = Math.max(
              0.4,
              Math.min(dist, hit.distance - HUSSAR_CHASE_OCCLUSION_PADDING),
            );
            targetEye = {
              x: controlled.pos.x + rayDir.x * safeDist,
              y: controlled.pos.y + rayDir.y * safeDist,
              z: controlled.pos.z + rayDir.z * safeDist,
            };
          }
        }

        if (!this.wasHussarChase || occluded) {
          this.chaseEyePos = { x: targetEye.x, y: targetEye.y, z: targetEye.z };
        } else {
          const blend = 1 - Math.exp(-9.0 * safeDt);
          this.chaseEyePos.x += (targetEye.x - this.chaseEyePos.x) * blend;
          this.chaseEyePos.y += (targetEye.y - this.chaseEyePos.y) * blend;
          this.chaseEyePos.z += (targetEye.z - this.chaseEyePos.z) * blend;
        }
        this.wasHussarChase = true;

        this.applyCameraFov(camera, HUSSAR_CHASE_FOV);
        camera.position.set(
          this.chaseEyePos.x + shakeOffsetX,
          this.chaseEyePos.y + shakeOffsetY,
          this.chaseEyePos.z + shakeOffsetZ,
        );
        camera.lookAt(
          controlled.pos.x + fwd.x * HUSSAR_CHASE_LOOK_AHEAD + shakeOffsetX * 0.25,
          controlled.pos.y + fwd.y * HUSSAR_CHASE_LOOK_AHEAD + shakeOffsetY * 0.25,
          controlled.pos.z + fwd.z * HUSSAR_CHASE_LOOK_AHEAD + shakeOffsetZ * 0.25,
        );
        this.updateCameraForwardYaw(camera);

        this.target.x = clamp(controlled.pos.x, 0, this.boardSizeX);
        this.target.y = clamp(controlled.pos.y, 2, Math.max(8, this.boardSizeY - 8));
        this.target.z = clamp(controlled.pos.z, 0, this.boardSizeZ);

        return { activeUnitOpacity: 1.0, hideActiveIndicators: false, fpsActive: false };
      }

      // Ground controlled critter (Woolly Ram, ground Hussar, or fog-visible enemy critter)
      this.wasHussarChase = false;
      this.applyCameraFov(camera, DEFAULT_FOV);
      const blend = 1 - Math.exp(-8.0 * safeDt);
      const maxY = Math.max(8, this.boardSizeY - 8);
      this.target.x += (clamp(controlled.pos.x, 0, this.boardSizeX) - this.target.x) * blend;
      this.target.y += (clamp(controlled.pos.y, 2, maxY) - this.target.y) * blend;
      this.target.z += (clamp(controlled.pos.z, 0, this.boardSizeZ) - this.target.z) * blend;

      this.applyOrbitTransform(camera, grid, shakeOffsetX, shakeOffsetY, shakeOffsetZ, safeDt);
      return { activeUnitOpacity: 1.0, hideActiveIndicators: false, fpsActive: false };
    }

    this.wasHussarChase = false;

    const active = engine ? engine.getActiveUnit() : null;
    const isHumanActingOrRetreat = this.isLocalActingOrRetreat(engine) || this.scope !== null;

    // 3. First-Person Aim mode (only on human ACTING/RETREAT turns so camera never traps inside a CPU ball)
    if (this.mode === 'fps' && isHumanActingOrRetreat && active && active.alive) {
      this.wasBehindMode = false;
      this.applyCameraFov(
        camera,
        this.scope === null
          ? this.fpsFov
          : THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(FPS_DEFAULT_FOV / 2)) / this.scope)),
      );

      const eyeX = active.pos.x + shakeOffsetX * 0.15;
      const eyeY = active.pos.y + FPS_EYE_OFFSET_Y + shakeOffsetY * 0.15;
      const eyeZ = active.pos.z + shakeOffsetZ * 0.15;

      this.easeLook(safeDt);
      const viewYaw = active.aimYaw + this.lookYaw;
      const viewPitch = clamp(active.aimPitch + this.lookPitch, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT);
      this.lookPitch = viewPitch - active.aimPitch; // pushing past straight up does not wind up
      const cosAim = Math.cos(viewPitch);
      const lookX = eyeX + Math.sin(viewYaw) * cosAim * 24;
      const lookY = eyeY + Math.sin(viewPitch) * 24;
      const lookZ = eyeZ + Math.cos(viewYaw) * cosAim * 24;

      camera.position.set(eyeX, eyeY, eyeZ);
      camera.lookAt(lookX, lookY, lookZ);
      this.updateCameraForwardYaw(camera);

      // Keep tabletop target synced so toggling back to tabletop feels seamless
      this.target.x = active.pos.x;
      this.target.y = active.pos.y;
      this.target.z = active.pos.z;
      this.followed = { ...active.pos };

      return { activeUnitOpacity: 0, hideActiveIndicators: true, fpsActive: true };
    }

    this.applyCameraFov(camera, DEFAULT_FOV);

    const activeVisibleToViewer =
      engine !== null &&
      active !== null &&
      active.alive &&
      engine.fog.isUnitVisibleToTeam(viewerTeam, active);

    // 4. Behind-the-Ball Aim mode (never behind a ball hidden in fog: that would show where it is)
    if (this.mode === 'behind' && active && activeVisibleToViewer) {
      const pivot: Vec3 = {
        x: active.pos.x,
        y: active.pos.y + 1.5,
        z: active.pos.z,
      };

      this.easeLook(safeDt);
      const viewYaw = active.aimYaw + this.lookYaw;
      const aimElev = clamp(0.24 - active.aimPitch * 0.22, 0.08, 0.52);
      const elev = clamp(aimElev - this.lookPitch, 0.08, LOOK_PITCH_LIMIT);
      this.lookPitch = aimElev - elev; // no wind-up past the limits
      // While raised, hold the height itself: `elev` moves with the aim
      let lift = this.wasBehindMode ? this.behindLift : 0;
      const wantLift = behindSightLift(grid, active.pos, pivot, viewYaw, elev, lift);
      if (this.wasBehindMode) {
        if (wantLift > 0) lift = Math.max(0, lift + this.behindElev - elev);
        lift += (wantLift - lift) * (1 - Math.exp(-BEHIND_SIGHT_EASE * safeDt));
      } else {
        lift = wantLift;
      }
      this.behindLift = lift;
      this.behindElev = elev;
      const { dir: armDir, dist: desiredDist } = behindArm(grid, pivot, viewYaw, elev + this.behindLift);

      // Snap inward immediately to prevent terrain clipping; ease smoothly outward.
      // On a rope walls swing past all the time: there it glides in, for a moment through the rock.
      const onRope = engine?.activeTool?.kind === 'rope';
      if (!this.wasBehindMode || (desiredDist <= this.behindDist && !onRope)) {
        this.behindDist = desiredDist;
      } else {
        const spring = 1 - Math.exp(-(desiredDist < this.behindDist ? BEHIND_ROPE_EASE : 9) * safeDt);
        this.behindDist += (desiredDist - this.behindDist) * spring;
      }
      this.wasBehindMode = true;

      const camX = pivot.x + armDir.x * this.behindDist + shakeOffsetX;
      const camY = pivot.y + armDir.y * this.behindDist + shakeOffsetY;
      const camZ = pivot.z + armDir.z * this.behindDist + shakeOffsetZ;

      // Over the ball, not up along the aim: a lob would show only sky, with the ball under the weapon bar.
      // Less far over it when a wall pushes the camera in, so its underside stays at the same height on screen.
      const over =
        ((1.5 + UNIT_COLLISION_RADIUS) * this.behindDist) / BEHIND_ARM_DIST - UNIT_COLLISION_RADIUS;
      // A shake turns the view as little as if it looked 14 blocks past the ball
      const ahead = 14 * this.lookAhead;
      const steady = ahead / (this.behindDist + ahead);
      camera.position.set(camX, camY, camZ);
      camera.lookAt(
        pivot.x + shakeOffsetX * steady,
        active.pos.y + over * this.lookAhead + shakeOffsetY * steady,
        pivot.z + shakeOffsetZ * steady,
      );
      this.updateCameraForwardYaw(camera);

      // Keep tabletop target synced so toggling back to tabletop feels seamless
      this.target.x = active.pos.x;
      this.target.y = active.pos.y;
      this.target.z = active.pos.z;
      this.followed = { ...active.pos };

      const activeUnitOpacity =
        this.behindDist < BEHIND_FADE_THRESHOLD ? BEHIND_FADE_OPACITY : 1.0;
      return { activeUnitOpacity, hideActiveIndicators: true, fpsActive: false };
    }

    this.wasBehindMode = false;

    // 5. Tabletop Orbit mode (default, and fallback during CPU turns / TURN_INTRO when FPS is selected)
    if (activeVisibleToViewer && active && !this.userControlledThisTurn) {
      const blend = this.followBlend(active.pos, 5.5, safeDt);
      this.target.x += (active.pos.x - this.target.x) * blend;
      this.target.y += (active.pos.y - this.target.y) * blend;
      this.target.z += (active.pos.z - this.target.z) * blend;
    }

    // while panned, hold the lift and the blocked flag (only for a ball the viewer can see: holding a hidden ball's would leak it)
    let want = 0;
    if (activeVisibleToViewer && active) {
      if (this.userControlledThisTurn) {
        want = this.sightLift;
        this.sightBlocked = heldSightBlocked;
      } else {
        const lift = sightPitch(grid, active.pos, this.yaw, this.pitch, this.distance);
        want = lift ?? 0;
        this.sightBlocked = lift === null;
      }
    }
    if (engine === null) this.sightLift = 0; // editor: no match, so no sight lift to ease out
    const sightRate = want > this.sightLift ? 8 : 4; // faster lurches while you turn the view
    this.sightLift += (want - this.sightLift) * (1 - Math.exp(-sightRate * safeDt));

    this.applyOrbitTransform(camera, grid, shakeOffsetX, shakeOffsetY, shakeOffsetZ, safeDt);
    return { activeUnitOpacity: 1.0, hideActiveIndicators: false, fpsActive: false };
  }

  /**
   * Side View: follows the action, else a controlled critter, else your ball (until you pan) along x; its
   * height moves only past a hop-sized slack. The view stays inside the strip and looks straight along −z.
   */
  private updateSide(
    camera: THREE.PerspectiveCamera,
    engine: MatchView | null,
    grid: VoxelGrid,
    isActionPhase: boolean,
    dt: number,
    shakeX: number,
    shakeY: number,
  ): CameraUpdateResult {
    this.wasBehindMode = false;
    this.wasHussarChase = false;
    this.applyCameraFov(camera, SIDE_FOV);

    let focus: Vec3 | null = null;
    if (engine && isActionPhase) {
      focus = this.resolveActionFocus(engine, dt);
    } else {
      this.hadActionObject = false;
      this.explosionHoldTimer = Math.max(0, this.explosionHoldTimer - dt);
      if (engine && !this.freeTarget) focus = this.sideIdleFocus(engine);
    }

    // A high shot: zoom out until the ground under it shows too (restored once the action ends).
    let ground: number | null = null;
    if (focus && isActionPhase) {
      ground = Math.floor(clamp(focus.y, 0, grid.sizeY - 1));
      while (ground > 0 && !grid.isSolid(Math.floor(focus.x), ground - 1, Math.floor(this.sidePlaneZ))) ground--;
      const need = (focus.y - ground) / SIDE_SHOT_FIT / SIDE_HALF_TAN + this.sidePlaneZ;
      if (need > this.distance) {
        this.preBarrageDistance ??= this.distance;
        this.distance += (Math.min(need, this.sideMaxDistance) - this.distance) * (1 - Math.exp(-5 * dt));
      }
    }

    // half the view at the strip's front face, which shows widest
    const halfH = (this.distance - this.sidePlaneZ) * SIDE_HALF_TAN;
    const halfW = halfH * camera.aspect;
    if (focus) {
      const blend = this.followBlend(focus, isActionPhase ? 7.0 : 5.5, dt);
      this.target.x += (focus.x - this.target.x) * blend;
      // during the action aim low enough to keep the ground above the weapon bar
      const aimY = ground === null ? focus.y : Math.min(focus.y, ground + 0.2 * halfH);
      const dy = aimY - this.target.y;
      const slack = Math.max(SIDE_HOP_SLACK, 0.3 * halfH);
      this.target.y += Math.sign(dy) * Math.max(0, Math.abs(dy) - slack) * blend;
      // close in, lag alone would carry a fall, a knock or a fast shot off screen
      const keepX = SIDE_KEEP_IN_FRAME * halfW;
      const keepY = SIDE_KEEP_IN_FRAME * halfH;
      if (
        this.sideReturning &&
        Math.abs(this.target.x - focus.x) <= keepX &&
        Math.abs(this.target.y - focus.y) <= keepY
      ) {
        this.sideReturning = false;
      }
      if (!this.sideReturning) {
        this.target.x = clamp(this.target.x, focus.x - keepX, focus.x + keepX);
        this.target.y = clamp(this.target.y, focus.y - keepY, focus.y + keepY);
      }
    }
    const held = this.clampSideView(this.target.x, this.target.y, this.distance, camera.aspect);
    this.target.x = held.x;
    this.target.y = held.y;
    this.target.z = this.sidePlaneZ;

    // The rope: widen and shift just enough to show its point with your ball, leaving `target` and `distance` alone.
    let widen = 0;
    let shiftX = 0;
    let shiftY = 0;
    const point = this.ropePoint;
    if (point && focus && !isActionPhase && !engine?.getControlledCritter()) {
      // the ball and the point are on the mid-plane, `distance` from the camera
      const inset = 2 * this.sideInset;
      const need =
        Math.max(
          Math.abs(point.y - focus.y) / (SIDE_ROPE_TOP + SIDE_ROPE_BOTTOM),
          Math.abs(point.x - focus.x) / ((2 * SIDE_ROPE_SIDE - inset) * camera.aspect),
        ) / SIDE_HALF_TAN;
      widen = clamp(need - this.distance, 0, this.sideMaxDistance - this.distance);
      // aim at where the zoom is heading, so zoom and shift arrive together
      const d = this.distance + widen;
      const h = d * SIDE_HALF_TAN;
      const w = h * camera.aspect;
      const base = this.clampSideView(held.x, held.y, d, camera.aspect);
      const goal = this.clampSideView(
        fitBoth(base.x, focus.x, point.x, (SIDE_ROPE_SIDE - inset) * w, SIDE_ROPE_SIDE * w),
        fitBoth(base.y, focus.y, point.y, SIDE_ROPE_BOTTOM * h, SIDE_ROPE_TOP * h),
        d,
        camera.aspect,
      );
      shiftX = goal.x - held.x;
      shiftY = goal.y - held.y;
    }
    const ease = 1 - Math.exp(-SIDE_ROPE_RATE * dt);
    this.sideWiden += (widen - this.sideWiden) * ease;
    this.sideWiden = Math.min(this.sideWiden, this.sideMaxDistance - this.distance);
    this.sideShift.x += (shiftX - this.sideShift.x) * ease;
    this.sideShift.y += (shiftY - this.sideShift.y) * ease;
    const distance = this.distance + this.sideWiden;
    const view = this.clampSideView(held.x + this.sideShift.x, held.y + this.sideShift.y, distance, camera.aspect);

    // shake translates the whole view, so it never tilts off −z
    const x = view.x + shakeX;
    const y = view.y + shakeY;
    camera.position.set(x, y, this.sidePlaneZ + distance);
    camera.lookAt(x, y, this.sidePlaneZ);
    return { activeUnitOpacity: 1.0, hideActiveIndicators: false, fpsActive: false };
  }

  /** A view centre held inside the strip, for a camera `distance` from its mid-plane. */
  private clampSideView(x: number, y: number, distance: number, aspect: number): { x: number; y: number } {
    const halfH = (distance - this.sidePlaneZ) * SIDE_HALF_TAN;
    const halfW = halfH * aspect;
    const left = -SIDE_EDGE_MARGIN - this.sideInset * 2 * halfW;
    return {
      x: clampView(x, left, this.boardSizeX + SIDE_EDGE_MARGIN, halfW),
      y: clampView(y, SIDE_VIEW_FLOOR, this.boardSizeY + SIDE_VIEW_HEADROOM, halfH),
    };
  }

  private sideIdleFocus(engine: MatchView): Vec3 | null {
    const viewerTeam = engine.getViewerTeamIndex();
    const controlled = engine.getControlledCritter();
    if (
      controlled &&
      (viewerTeam === null ||
        controlled.ownerTeamIndex === viewerTeam ||
        engine.fog.isPointVisible(viewerTeam, controlled.pos))
    ) {
      return controlled.pos;
    }
    const active = engine.getActiveUnit();
    if (active?.alive && !this.userControlledThisTurn && engine.fog.isUnitVisibleToTeam(viewerTeam, active)) {
      return active.pos;
    }
    return null;
  }

  private applyCameraFov(camera: THREE.PerspectiveCamera, targetFov: number): void {
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
  }

  private resolveActionFocus(engine: MatchView, dt: number): Vec3 | null {
    const viewerTeam = engine.getViewerTeamIndex();

    // Priority 1: Visible active non-meteor projectiles (friendly shots & turret shells always visible)
    const visibleProjs = engine.projectiles.filter((p) => {
      if (p.isMeteor) return false;
      if (viewerTeam === null) return true;
      const ownerTeam =
        p.ownerTeamIndex !== undefined
          ? p.ownerTeamIndex
          : engine.units.find((u) => u.id === p.ownerId)?.teamIndex;
      if (ownerTeam === viewerTeam) return true;
      return engine.fog.isPointVisible(viewerTeam, p.pos);
    });
    if (visibleProjs.length > 0) {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (const p of visibleProjs) {
        sx += p.pos.x;
        sy += p.pos.y;
        sz += p.pos.z;
      }
      const inv = 1 / visibleProjs.length;
      const centroid: Vec3 = { x: sx * inv, y: sy * inv, z: sz * inv };
      this.lastActionFocus = centroid;
      this.hadActionObject = true;
      this.explosionHoldTimer = 0;
      return centroid;
    }

    // Priority 1b: Active super-weapon disasters (Fog-gated; meteor_barrage focuses island center)
    const disasterFocus = engine.getDisasterFocusPoint();
    if (disasterFocus) {
      let disasterVisible =
        viewerTeam === null || engine.fog.isPointVisible(viewerTeam, disasterFocus);
      if (!disasterVisible) {
        const focusDisaster = engine.activeDisasters.find(
          (d) =>
            d.phase !== 'done' &&
            d.kind !== 'earthquake' &&
            ((d.kind === 'meteor_barrage' &&
              Math.abs(engine.grid.sizeX / 2 - disasterFocus.x) < 1e-3 &&
              Math.abs(d.pos.y - disasterFocus.y) < 1e-3 &&
              Math.abs(engine.grid.sizeZ / 2 - disasterFocus.z) < 1e-3) ||
              (Math.abs(d.pos.x - disasterFocus.x) < 1e-3 &&
                Math.abs(d.pos.y - disasterFocus.y) < 1e-3 &&
                Math.abs(d.pos.z - disasterFocus.z) < 1e-3)),
        );
        if (focusDisaster) {
          disasterVisible =
            focusDisaster.ownerTeamIndex === viewerTeam ||
            focusDisaster.kind === 'meteor_barrage' ||
            engine.fog.isPointVisible(viewerTeam!, focusDisaster.target);
        }
      }
      if (disasterVisible) {
        const focus: Vec3 = { x: disasterFocus.x, y: disasterFocus.y, z: disasterFocus.z };
        this.lastActionFocus = focus;
        this.hadActionObject = true;
        this.explosionHoldTimer = 0;
        return focus;
      }
    }

    // Priority 1c: Forts turret overwatch telegraph focus (Fog-gated; active friendly turrets always visible)
    const fortFocus = engine.getFortFocusPoint();
    if (fortFocus) {
      let fortVisible =
        viewerTeam === null || engine.fog.isPointVisible(viewerTeam, fortFocus);
      if (!fortVisible && engine.forts) {
        fortVisible = engine.forts.buildings.some(
          (b) =>
            b.alive &&
            !b.isolated &&
            b.kind === 'turret' &&
            b.teamIndex === viewerTeam &&
            Math.hypot(b.pos.x - fortFocus.x, b.pos.z - fortFocus.z) <= 1,
        );
      }
      if (fortVisible) {
        const focus: Vec3 = { x: fortFocus.x, y: fortFocus.y, z: fortFocus.z };
        this.lastActionFocus = focus;
        this.hadActionObject = true;
        this.explosionHoldTimer = 0;
        return focus;
      }
    }

    // Priority 2: Visible falling parachuting crate
    const fallingCrate = engine.crates.find(
      (c) => c.parachuting && engine.fog.isPointVisible(viewerTeam, c.pos),
    );
    if (fallingCrate) {
      const focus: Vec3 = { ...fallingCrate.pos };
      this.lastActionFocus = focus;
      this.hadActionObject = true;
      this.explosionHoldTimer = 0;
      return focus;
    }

    // Priority 3: Visible triggered proximity mine
    const triggeredMine = engine.mines.find(
      (m) => m.triggered && engine.fog.isPointVisible(viewerTeam, m.pos),
    );
    if (triggeredMine) {
      const focus: Vec3 = { ...triggeredMine.pos };
      this.lastActionFocus = focus;
      this.hadActionObject = true;
      this.explosionHoldTimer = 0;
      return focus;
    }

    // Priority 3b: During RESOLVING with no projectiles left, track active visible critter or hazard centroid
    if (engine.phase === 'RESOLVING' && engine.projectiles.length === 0) {
      const critterFocus = engine.getCritterFocusPoint();
      if (
        critterFocus &&
        (viewerTeam === null ||
          engine.activeCritters.some((c) => c.ownerTeamIndex === viewerTeam) ||
          engine.fog.isPointVisible(viewerTeam, critterFocus))
      ) {
        const focus: Vec3 = { x: critterFocus.x, y: critterFocus.y, z: critterFocus.z };
        this.lastActionFocus = focus;
        this.hadActionObject = true;
        this.explosionHoldTimer = 0;
        return focus;
      }

      const hazardFocus = engine.getHazardFocusPoint();
      if (
        hazardFocus &&
        (viewerTeam === null || engine.fog.isPointVisible(viewerTeam, hazardFocus))
      ) {
        const focus: Vec3 = { x: hazardFocus.x, y: hazardFocus.y, z: hazardFocus.z };
        this.lastActionFocus = focus;
        this.hadActionObject = true;
        this.explosionHoldTimer = 0;
        return focus;
      }
    }

    // Priority 4: Hold last explosion / impact location for a moment
    if (this.hadActionObject) {
      this.hadActionObject = false;
      this.explosionHoldTimer = this.ownHitFrom ? OWN_HIT_HOLD_DURATION : EXPLOSION_HOLD_DURATION;
    }

    if (this.explosionHoldTimer > 0 && this.lastActionFocus) {
      this.explosionHoldTimer = Math.max(0, this.explosionHoldTimer - dt);
      return this.lastActionFocus;
    }

    // Fallback: track any visible moving/airborne unit being knocked back, else visible active unit
    const flyingUnit = engine.units.find(
      (u) =>
        u.alive &&
        engine.fog.isUnitVisibleToTeam(viewerTeam, u) &&
        (!u.settled || Math.hypot(u.vel.x, u.vel.y, u.vel.z) > 1.5),
    );
    if (flyingUnit) {
      return flyingUnit.pos;
    }

    const active = engine.getActiveUnit();
    if (active && active.alive && engine.fog.isUnitVisibleToTeam(viewerTeam, active)) {
      return active.pos;
    }
    return this.lastActionFocus;
  }

  private applyOrbitTransform(
    camera: THREE.PerspectiveCamera,
    grid: VoxelGrid,
    shakeX: number,
    shakeY: number,
    shakeZ: number,
    dt: number,
  ): void {
    const pitch = Math.min(MAX_PITCH, this.pitch + this.sightLift);
    const cosP = Math.cos(pitch);
    const camX = this.target.x + Math.sin(this.yaw) * cosP * this.distance + shakeX;
    const rawY = this.target.y + Math.sin(pitch) * this.distance + shakeY;
    const camZ = this.target.z + Math.cos(this.yaw) * cosP * this.distance + shakeZ;

    // Eased lift: rise early ahead of hills, settle slowly after them
    let softY = -Infinity;
    for (const ox of [-6, 0, 6]) {
      for (const oz of [-6, 0, 6]) {
        // The ground under the lens: a rock or crane overhead must not shove the view above it
        softY = Math.max(softY, grid.groundAt(camX + ox, rawY, camZ + oz) + 2.6);
      }
    }
    const wantLift = Math.max(0, softY - rawY);
    const rate = wantLift > this.orbitLift ? 12 : 4;
    this.orbitLift += (wantLift - this.orbitLift) * (1 - Math.exp(-rate * Math.min(dt, 0.1)));
    let camY = rawY + this.orbitLift;

    // Prevent the Tabletop orbit lens from clipping inside solid foreground voxel hills
    if (
      camX >= -0.5 &&
      camX <= grid.sizeX + 0.5 &&
      camZ >= -0.5 &&
      camZ <= grid.sizeZ + 0.5 &&
      camY < grid.sizeY + 1.5
    ) {
      const pad = 0.55;
      let highestSolidY = -1;
      for (const ox of [-pad, 0, pad]) {
        for (const oz of [-pad, 0, pad]) {
          const sx = camX + ox;
          const sz = camZ + oz;
          if (grid.isSolid(sx, camY, sz) || grid.isSolid(sx, camY - 0.55, sz)) {
            let y = Math.max(0, Math.floor(camY));
            while (y < grid.sizeY && grid.isSolid(sx, y, sz)) {
              y++;
            }
            if (y > highestSolidY) {
              highestSolidY = y;
            }
          }
        }
      }
      if (highestSolidY >= 0) {
        camY = Math.max(camY, highestSolidY + 1.6);
      }
    }

    camera.position.set(camX, camY, camZ);
    camera.lookAt(
      this.target.x + shakeX * 0.25,
      this.target.y + shakeY * 0.25,
      this.target.z + shakeZ * 0.25,
    );
    this.updateCameraForwardYaw(camera);
  }

  private updateCameraForwardYaw(camera: THREE.PerspectiveCamera): void {
    camera.getWorldDirection(this.tmpLookDir);
    if (Math.hypot(this.tmpLookDir.x, this.tmpLookDir.z) > 1e-5) {
      this.cameraForwardYaw = Math.atan2(this.tmpLookDir.x, this.tmpLookDir.z);
    }
  }
}
