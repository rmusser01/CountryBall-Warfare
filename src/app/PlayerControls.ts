// The local player's controls: the held keys, the input waiting for the next step, what they mean
// for the camera and the ball, and pointer lock. The listeners call in; nobody else writes this state.
import type { ActiveMatchSession } from '../net/MatchSession';
import { clamp } from '../sim/core/math';
import { CHARGE_DURATION } from '../sim/game/MatchEngine';
import { GunLock } from '../sim/game/GunLock';
import { usesHeldJump } from '../sim/game/Pogo';
import type { MatchView, PlayerInput, WeaponId } from '../sim/game/Types';
import { GUNS, isGun, QUICK_BAR_WEAPONS, WEAPONS } from '../sim/game/Weapons';
import { swims } from '../sim/physics/Shoes';
import { raycastVoxels } from '../sim/physics/VoxelRaycast';
import { SIEGE_TOAST_MS } from '../ui/MatchHud';
import { JumpTaps, pointingDelta, reelInput, releaseSpentKeys, swimInput } from '../ui/ropeKeys';
import { secondPress } from '../ui/secondPress';
import { aimKeys, KeyRamp, mapSideViewKeys } from '../ui/sideControls';
import { spendDirectionKeys } from '../ui/spentKeys';
import { edgePanInput, isAwaitingTarget, isFreeTargetCamera, isSuperStrikeWeapon } from '../ui/targetPan';
import { type App, PLACEMENT_RAY_MAX_DIST, pointerRay } from './App';

const POINTER_LOCK_SETTLE_MS = 40;
const POINTER_LOCK_MAX_DELTA = 120;
const KEY_AIM_YAW_SPEED = 1.65;
const KEY_AIM_PITCH_SPEED = 1.25;
const TORCH_TURN_SPEED = 2.4;
const KEY_CAMERA_TURN_SPEED = 2.2;
const KEY_CAMERA_TURN_EASE = 12;
const ZOOM_EASE = 14;
const HUSSAR_YAW_RATE = 2.4;
const HUSSAR_PITCH_RATE = 1.9;
const BEHIND_DRAG_YAW_SENSITIVITY = 0.0065;
const BEHIND_DRAG_PITCH_SENSITIVITY = 0.0055;
const FPS_DRAG_YAW_SENSITIVITY = 0.0045;
const FPS_DRAG_PITCH_SENSITIVITY = 0.0040;

const IDLE_INPUT: PlayerInput = {
  moveX: 0,
  moveZ: 0,
  jump: false,
  aimDeltaYaw: 0,
  aimDeltaPitch: 0,
  fireHeld: false,
};

export type PlayerControls = ReturnType<typeof createPlayerControls>;

export function createPlayerControls(app: App) {
  const heldKeys = new Set<string>();
  let pendingJump = false;
  let pendingBackflip = false;
  let pendingLongJump = false;
  const jumpTaps = new JumpTaps();
  const aimYawRamp = new KeyRamp();
  const aimPitchRamp = new KeyRamp();
  let cameraTurnSpeed = 0; // Q/E, eased
  let zoomLeft = 0; // wheel movement still to be eased in
  // I/J/K/L stop the rope following the mouse until it moves again
  let pointingPaused = false;
  const gunLock = new GunLock();
  let fireReleaseSuppressed = false;
  // Keys still down when our blowtorch stopped or rope let go; inert until released (see spendDirectionKeys)
  const spentKeys = new Set<string>();
  let prevOwnTool: string | null = null;
  // Online hold timing for `releaseCharge` (see buildInput)
  let onlineHoldStartMs: number | null = null;
  let onlineHoldKey = '';
  let pendingAimDeltaYaw = 0;
  let pendingAimDeltaPitch = 0;
  let pointerLockedAtMs = 0;
  const skipAsked = secondPress(SIEGE_TOAST_MS);

  // Helper predicates
  const isHumanTurn = (): boolean => {
    const view = app.modes.session?.view ?? null;
    return view !== null && view.isLocalPlayerControllingTurn();
  };

  /** The HUD's Skip turn / End turn button, and the gamepad's held Back. */
  const skipOwnTurn = (): void => {
    app.sound.unlock();
    if (!app.modes.session || app.modes.paused || app.endOverlay.isOpen() || !isHumanTurn()) return;
    app.modes.session.skipTurn();
  };

  const isHumanActing = (): boolean => {
    const view = app.modes.session?.view ?? null;
    return (
      view !== null &&
      !app.modes.paused &&
      !app.endOverlay.isOpen() &&
      view.phase === 'ACTING' &&
      view.isLocalPlayerControllingTurn()
    );
  };

  /** The local human's weapon needs a click on a target before it can be used, in any view. */
  const isTargetNeeded = (): boolean => {
    const view = app.modes.session?.view ?? null;
    return (
      view !== null &&
      isHumanActing() &&
      view.activeTool === null &&
      isAwaitingTarget(view.selectedWeapon, view.homingTarget)
    );
  };

  /** Waiting for a target in a view that can slide: the camera roams free, the ball stays put. */
  const isAwaitingPick = (): boolean => isTargetNeeded() && isFreeTargetCamera(app.camera.mode);

  /** Behind-the-ball and first-person cameras cannot slide, so there the arrows keep aiming. */
  const arrowsAim = (): boolean => app.camera.mode === 'behind' || app.camera.mode === 'fps';

  /**
   * Free look hides the pointer, so never while something on screen needs clicking (picking a target included).
   * Nor while firing from a view that rides the aim, so you see where the shot goes.
   */
  const canFreeLook = (): boolean => {
    const view = app.modes.session?.view ?? null;
    return (
      app.modes.mode === 'match' &&
      view !== null &&
      view.phase !== 'MATCH_OVER' &&
      app.camera.mode !== 'side' &&
      !app.camera.isChasing &&
      !app.modes.paused &&
      !app.endOverlay.isOpen() &&
      !app.matchHud.isArsenalDrawerOpen() &&
      !app.matchHud.isFortBuildTrayOpen() &&
      app.placement.fort === null &&
      !isTargetNeeded() &&
      !(arrowsAim() && heldKeys.has('KeyF') && isHumanControlling())
    );
  };

  const setFreeLook = (on: boolean): void => {
    if (on === app.camera.freeLook || (on && !canFreeLook())) return;
    app.camera.freeLook = on;
    app.drag.active = false;
    // where the pointer was says nothing now: no rope aiming or edge scrolling until it moves again
    app.pointer.over = false;
    if (on) requestPointerLockSafe();
    else exitPointerLockSafe();
  };

  /** The local player's ball is on the rope, standing or swinging. */
  const isHanging = (view: MatchView): boolean =>
    view.activeTool?.kind === 'rope' && view.isLocalPlayerControllingTurn();

  /** The local player's ball is under water in scuba gear. */
  const isSwimming = (view: MatchView): boolean => {
    const unit = view.getActiveUnit();
    return Boolean(unit?.alive && swims(unit, view.waterLevel) && view.isLocalPlayerControllingTurn());
  };

  /** Arrows look around the map, on any turn. While a target is being picked, buildInput pans. */
  const lookWithArrows = (dt: number): void => {
    if (app.modes.paused || app.endOverlay.isOpen() || app.matchHud.isArsenalDrawerOpen() || arrowsAim()) return;
    if (isAwaitingPick()) return;
    if (app.modes.session && isHanging(app.modes.session.view)) return; // up/down climb
    const has = (c: string): number => (heldKeys.has(c) ? 1 : 0);
    const forward = has('ArrowUp') - has('ArrowDown');
    const right = has('ArrowRight') - has('ArrowLeft');
    if (forward !== 0 || right !== 0) app.camera.panByInput(forward, right, dt);
  };

  /** The view rides the aim and the ball is ours to aim, so Q/E turn both (free look turns the view alone). */
  const turnAims = (): boolean =>
    arrowsAim() &&
    !app.camera.freeLook &&
    isHumanControlling() &&
    app.modes.session?.view.activeTool?.kind !== 'critter_control';

  /** Q/E turn the camera, on any turn, except while they climb the rope. */
  const turnWithKeys = (dt: number): void => {
    const climbing = app.modes.session !== null && isHanging(app.modes.session.view);
    if (app.modes.paused || app.endOverlay.isOpen() || app.matchHud.isArsenalDrawerOpen() || climbing || turnAims()) {
      cameraTurnSpeed = 0;
      return;
    }
    const dir = (heldKeys.has('KeyQ') ? 1 : 0) - (heldKeys.has('KeyE') ? 1 : 0);
    cameraTurnSpeed += (dir * KEY_CAMERA_TURN_SPEED - cameraTurnSpeed) * (1 - Math.exp(-KEY_CAMERA_TURN_EASE * dt));
    if (dir === 0 && Math.abs(cameraTurnSpeed) < 0.02) cameraTurnSpeed = 0;
    if (cameraTurnSpeed !== 0) app.camera.turn(cameraTurnSpeed * dt);
  };

  /** The mouse wheel zooms over a few frames instead of jumping. */
  const easeZoom = (dt: number): void => {
    if (zoomLeft === 0) return;
    const step = Math.abs(zoomLeft) < 0.05 ? zoomLeft : zoomLeft * (1 - Math.exp(-ZOOM_EASE * dt));
    zoomLeft -= step;
    app.camera.zoom(step);
  };

  const isHumanControlling = (): boolean => {
    const view = app.modes.session?.view ?? null;
    return (
      view !== null &&
      !app.modes.paused &&
      !app.endOverlay.isOpen() &&
      (view.phase === 'ACTING' || view.phase === 'RETREAT') &&
      view.isLocalPlayerControllingTurn()
    );
  };

  const isShotgunMidBurst = (view: MatchView): boolean => {
    return (
      view.phase === 'ACTING' &&
      view.selectedWeapon === 'shotgun' &&
      view.shotgunShotsLeft < WEAPONS.shotgun.shotsPerTurn
    );
  };

  const isPointerLocked = (): boolean => {
    return document.pointerLockElement === app.diorama.canvas;
  };

  const requestPointerLockSafe = (): void => {
    try {
      const lockPromise = app.diorama.canvas.requestPointerLock?.() as Promise<void> | undefined;
      if (lockPromise && typeof lockPromise.catch === 'function') {
        void lockPromise.catch(() => {
          // Ignore async Pointer Lock rejections (e.g., WrongDocumentError / embedded webviews)
        });
      }
    } catch {
      // Ignore if Pointer Lock is unavailable
    }
  };

  /** Mouse-look movement of one pointer event; none just after locking, when browsers report a jump. */
  const lookDelta = (e: PointerEvent): { dx: number; dy: number } => {
    if (performance.now() - pointerLockedAtMs < POINTER_LOCK_SETTLE_MS) return { dx: 0, dy: 0 };
    return {
      dx: clamp(e.movementX, -POINTER_LOCK_MAX_DELTA, POINTER_LOCK_MAX_DELTA),
      dy: clamp(e.movementY, -POINTER_LOCK_MAX_DELTA, POINTER_LOCK_MAX_DELTA),
    };
  };

  const exitPointerLockSafe = (): void => {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore browser/headless Pointer Lock exit errors
    }
  };

  const reset = (): void => {
    setFreeLook(false);
    heldKeys.clear();
    spentKeys.clear();
    prevOwnTool = null;
    pendingJump = false;
    pendingBackflip = false;
    pendingLongJump = false;
    jumpTaps.reset();
    cameraTurnSpeed = 0;
    zoomLeft = 0;
    gunLock.reset();
    pointingPaused = false;
    fireReleaseSuppressed = false;
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;
    app.placement.clearHover();
    app.placement.clearFort();
    app.drag.active = false;
    app.drag.pointerId = -1;
    app.drag.button = -1;
    app.drag.totalDist = 0;
  };

  const cancelCharge = (): void => {
    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || !view.isCharging) return;
    app.modes.session.cancelCharge();
    if (heldKeys.has('KeyF')) {
      fireReleaseSuppressed = true;
    }
    app.sound.updateChargeHum(false, 0);
  };

  // When our burn or rope ends, the keys that were working it go inert until pressed again
  const noteToolEnd = (view: ActiveMatchSession['view']): void => {
    const tool = view.isLocalPlayerControllingTurn() ? (view.activeTool?.kind ?? null) : null;
    if (prevOwnTool === 'blowtorch' && tool !== 'blowtorch') spendDirectionKeys(heldKeys, spentKeys);
    if (prevOwnTool === 'rope' && tool !== 'rope') {
      spendDirectionKeys(heldKeys, spentKeys, releaseSpentKeys(Boolean(view.grid.strip)));
    }
    prevOwnTool = tool;
  };

  /** No player input this step. */
  const drop = (view: ActiveMatchSession['view']): void => {
    pendingJump = false;
    pendingBackflip = false;
    pendingLongJump = false;
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;
    aimYawRamp.step(0, 0);
    aimPitchRamp.step(0, 0);
    // One press, one shotgun shell: F held while the first resolves must not fire the second
    if (view.phase === 'RESOLVING' && view.isLocalPlayerControllingTurn() && heldKeys.has('KeyF')) {
      fireReleaseSuppressed = true;
    }
  };

  // Build PlayerInput for a locally human-controlled turn
  const buildInput = (activeSession: ActiveMatchSession, stepDt: number): PlayerInput => {
    const view = activeSession.view;
    noteToolEnd(view);
    if (app.matchHud.isArsenalDrawerOpen() || app.matchHud.isFortBuildTrayOpen()) {
      drop(view);
      return IDLE_INPUT;
    }

    if (view.activeTool?.kind === 'critter_control') {
      const aim = aimKeys(heldKeys, arrowsAim());
      const steerYawInput = clamp(
        (heldKeys.has('KeyA') ? 1 : 0) - (heldKeys.has('KeyD') ? 1 : 0) + aim.yaw, -1, 1);
      const steerPitchInput = clamp(
        (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0) + aim.pitch, -1, 1);
      const aimDeltaYaw = steerYawInput * HUSSAR_YAW_RATE * stepDt + pendingAimDeltaYaw;
      const aimDeltaPitch = steerPitchInput * HUSSAR_PITCH_RATE * stepDt + pendingAimDeltaPitch;
      pendingAimDeltaYaw = 0;
      pendingAimDeltaPitch = 0;
      pendingJump = false;
      pendingBackflip = false;
      pendingLongJump = false;
      const fireHeld = heldKeys.has('KeyF') && !fireReleaseSuppressed;
      return { moveX: 0, moveZ: 0, jump: false, aimDeltaYaw, aimDeltaPitch, fireHeld };
    }

    const active = view.getActiveUnit();
    // Behind/FPS: movement is relative to the ball's aim, so it must strafe rather than turn
    const aimRelative = (app.camera.mode === 'behind' || app.camera.mode === 'fps') && active;
    const refYaw = aimRelative ? active.aimYaw : app.camera.getCameraYaw();
    const sideView = view.grid.strip;
    const hanging = isHanging(view);
    const sideKeys = mapSideViewKeys(heldKeys, hanging);

    const forwardInput = (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0);
    const rightInput = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);

    // forward = (sin(yaw), 0, cos(yaw)), right = forward × up = (-cos(yaw), 0, sin(yaw))
    const sinY = Math.sin(refYaw);
    const cosY = Math.cos(refYaw);
    let moveX = sinY * forwardInput - cosY * rightInput;
    let moveZ = cosY * forwardInput + sinY * rightInput;
    if (sideView) {
      // Side View: A/D walk along x, W/S tilt the aim; no z movement
      moveX = sideKeys.moveX;
      moveZ = 0;
    }
    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 1) {
      moveX /= moveLen;
      moveZ /= moveLen;
    }

    const awaitingPick = isAwaitingPick();
    if (awaitingPick) {
      // Picking a target: WASD and arrows pan the camera (and the pointer at a screen edge), not the ball
      const has = (...c: string[]): number => (c.some((k) => heldKeys.has(k)) ? 1 : 0);
      let panFwd = has('KeyW', 'ArrowUp') - has('KeyS', 'ArrowDown');
      let panRight = has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft');
      if (app.pointer.over && app.pointer.at && !app.drag.active) {
        const r = app.diorama.canvas.getBoundingClientRect();
        const edge = edgePanInput(
          app.pointer.at.x - r.left,
          app.pointer.at.y - r.top,
          r.width,
          r.height,
        );
        panFwd = clamp(panFwd + edge.forward, -1, 1);
        panRight = clamp(panRight + edge.right, -1, 1);
      }
      app.camera.panByInput(panFwd, panRight, stepDt);
      moveX = 0;
      moveZ = 0;
      pendingAimDeltaYaw = 0;
      pendingAimDeltaPitch = 0;
    }

    const aim = aimKeys(heldKeys, arrowsAim(), hanging, turnAims());
    const keyYawDelta =
      aimYawRamp.step(sideView || awaitingPick ? 0 : aim.yaw, stepDt) * KEY_AIM_YAW_SPEED * app.camera.aimScale * stepDt;
    const keyPitchDelta =
      aimPitchRamp.step(awaitingPick ? 0 : sideView ? sideKeys.aimPitchDir : aim.pitch, stepDt) *
      KEY_AIM_PITCH_SPEED *
      app.camera.aimScale *
      stepDt;

    let aimDeltaYaw = sideView ? 0 : keyYawDelta + pendingAimDeltaYaw;
    let aimDeltaPitch = keyPitchDelta + pendingAimDeltaPitch;
    // 3D blowtorch: A/D and J/L turn it left/right of its own heading. Camera-relative
    // movement would stop at the pressed screen direction and never turn right round.
    if (view.activeTool?.kind === 'blowtorch' && !sideView) {
      const turn = clamp(
        (heldKeys.has('KeyA') ? 1 : 0) - (heldKeys.has('KeyD') ? 1 : 0) + aim.yaw, -1, 1);
      aimDeltaYaw = turn * TORCH_TURN_SPEED * stepDt + pendingAimDeltaYaw;
      // W/S tilt it too, as they do in Side View
      const tilt = clamp(
        (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0) + aim.pitch, -1, 1);
      aimDeltaPitch = tilt * KEY_AIM_PITCH_SPEED * stepDt + pendingAimDeltaPitch;
      moveX = 0;
      moveZ = 0;
    }
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;

    // 3D Tabletop: with the rope selected the ball aims at the block under the mouse pointer
    if (['KeyI', 'KeyJ', 'KeyK', 'KeyL'].some((k) => heldKeys.has(k))) pointingPaused = true;
    let pointing = false;
    if (
      active &&
      app.camera.mode === 'tabletop' &&
      view.selectedWeapon === 'rope' &&
      isHumanActing() &&
      !pointingPaused &&
      !app.camera.freeLook &&
      !app.drag.active &&
      app.pointer.over &&
      app.pointer.at
    ) {
      const ray = pointerRay(app.diorama, app.pointer.at.x, app.pointer.at.y);
      const hit = ray && raycastVoxels(view.grid, ray.origin, ray.dir, PLACEMENT_RAY_MAX_DIST);
      if (hit?.hit) {
        const delta = pointingDelta(active, hit.point, hit.normal);
        aimDeltaYaw = delta.yaw;
        aimDeltaPitch = delta.pitch;
        pointing = true;
      }
    }

    // 3D guns: near an enemy in range the sight snaps on and follows, until it is steered away
    const gun = view.selectedWeapon;
    if (active && !sideView && isGun(gun) && view.activeTool === null && app.placement.fort === null && isHumanActing()) {
      const viewerTeam = view.getViewerTeamIndex();
      const turn = gunLock.step(
        `${view.turnCount}:${active.id}`,
        view.grid,
        view.units.filter((u) => view.fog.isUnitVisibleToTeam(viewerTeam, u)),
        active,
        GUNS[gun].lockRange,
        { yaw: aimDeltaYaw, pitch: aimDeltaPitch },
        stepDt,
        heldKeys.has('KeyF'),
        app.camera.aimScale,
      );
      aimDeltaYaw = turn.yaw;
      aimDeltaPitch = turn.pitch;
    } else if (view.activeTool?.kind === 'smg') {
      aimDeltaPitch += gunLock.steady(view.activeTool.shotsFired);
    } else {
      gunLock.reset();
    }

    if (
      activeSession.mode === 'online' &&
      view.isLocalPlayerControllingTurn() &&
      view.activeTool?.kind !== 'smg' &&
      view.activeTool?.kind !== 'drill'
    ) {
      if (aimDeltaYaw !== 0 || aimDeltaPitch !== 0) {
        if (active && active.alive) {
          activeSession.setLocalAim?.(
            active.aimYaw + aimDeltaYaw,
            active.aimPitch + aimDeltaPitch,
          );
        }
      }
      aimDeltaYaw = 0;
      aimDeltaPitch = 0;
    }

    // Space does nothing while picking a spot, so a stray press can't hop the ball
    const jump =
      !awaitingPick &&
      (pendingJump || (usesHeldJump(view.activeTool) && heldKeys.has('Space')));
    pendingJump = false;
    const longJump = !awaitingPick && pendingLongJump;
    const backflip = !awaitingPick && pendingBackflip;
    pendingBackflip = false;
    pendingLongJump = false;

    const fireHeld =
      app.placement.fort === null &&
      heldKeys.has('KeyF') &&
      !fireReleaseSuppressed &&
      view.phase === 'ACTING' &&
      view.selectedWeapon !== 'airstrike' &&
      view.selectedWeapon !== 'napalm_strike' &&
      view.selectedWeapon !== 'teleport' &&
      view.selectedWeapon !== 'girder' &&
      !isSuperStrikeWeapon(view.selectedWeapon);

    // Online: time the hold locally so the release can report the charge the player actually saw.
    let releaseCharge: number | undefined;
    if (activeSession.mode === 'online') {
      const holdKey = `${view.phase}:${view.activeUnitId}`;
      if (holdKey !== onlineHoldKey) {
        onlineHoldKey = holdKey;
        onlineHoldStartMs = null;
      }
      if (fireHeld && onlineHoldStartMs === null) {
        onlineHoldStartMs = performance.now();
      } else if (!fireHeld && onlineHoldStartMs !== null) {
        const heldSeconds = (performance.now() - onlineHoldStartMs) / 1000;
        releaseCharge = clamp(heldSeconds / CHARGE_DURATION, 0, 1);
        onlineHoldStartMs = null;
      }
    }

    return {
      moveX,
      moveZ,
      jump,
      backflip,
      longJump,
      reel: hanging ? reelInput(heldKeys, sideView) : isSwimming(view) ? swimInput(heldKeys) : 0,
      aimDeltaYaw,
      aimDeltaPitch,
      fireHeld,
      releaseCharge,
      // Pointing and a gun's lock hold the aim, so walking mustn't turn it
      strafe: Boolean(aimRelative) || pointing || gunLock.targetId !== null,
    };
  };

  /**
   * The match part of the keydown listener. True when the key was spent or ran a command;
   * false when it did nothing, or is only held for buildInput and perFrame to read.
   */
  const keyDown = (e: KeyboardEvent): boolean => {
    const session = app.modes.session;
    const view = session?.view ?? null;
    if (!session || !view) return false;

    if (spentKeys.has(e.code)) {
      return true;
    }
    heldKeys.add(e.code);

    if (e.repeat) {
      return false;
    }

    // Camera controls
    if (e.code === 'KeyZ') {
      setFreeLook(!app.camera.freeLook);
      return true;
    }
    if (e.code === 'KeyC') {
      if (app.placement.isTabletopForced(view)) {
        app.camera.setMode('tabletop');
      } else {
        app.camera.toggleMode();
      }
      return true;
    }
    if (e.code === 'KeyV') {
      if (app.placement.isTabletopForced(view)) {
        app.camera.setMode('tabletop');
      } else {
        app.camera.toggleFps();
      }
      return true;
    }
    if (e.code === 'KeyH') {
      const active = view.getActiveUnit();
      const viewerTeam = view.getViewerTeamIndex();
      if (active && view.fog.isUnitVisibleToTeam(viewerTeam, active)) {
        app.camera.recenter(active.pos);
      } else if (viewerTeam !== null) {
        const ownUnit = view.units.find((u) => u.alive && u.teamIndex === viewerTeam);
        if (ownUnit) {
          app.camera.recenter(ownUnit.pos);
        }
      }
      return true;
    }

    // Saying something (online) works on anyone's turn
    if (e.code === 'KeyP') {
      if (!e.repeat) app.matchHud.togglePhrases();
      return true;
    }
    if (e.code.startsWith('Digit') && app.matchHud.pickPhrase(Number(e.code.slice(5)))) return true;

    // Human turn discrete commands
    if (!isHumanTurn()) {
      return false;
    }

    if (e.code === 'KeyB') {
      if (
        isHumanActing() &&
        view.forts !== null &&
        !view.forts.fortActionUsedThisTurn &&
        !view.isCharging &&
        view.activeTool === null &&
        !isShotgunMidBurst(view)
      ) {
        const opened = app.matchHud.toggleFortBuildTray();
        if (opened) {
          app.camera.setMode('tabletop');
        } else {
          app.placement.clearFort();
        }
      }
      return true;
    }
    if (e.code === 'KeyT') {
      if (!e.repeat && isHumanActing()) session.cycleUnit();
      return true;
    }
    if (e.code === 'Tab') {
      app.placement.clearFort();
      app.matchHud.closeFortBuildTray();
      app.matchHud.toggleArsenalDrawer();
      return true;
    }
    if (e.code === 'KeyX' && isHumanActing()) {
      if (view.activeTool?.kind === 'jetpack') {
        session.detachJetpack();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      } else if (view.activeTool?.kind === 'pogo') {
        session.detachPogo();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      } else if (view.activeTool?.kind === 'parachute') {
        session.detachParachute();
        if (heldKeys.has('KeyF')) {
          fireReleaseSuppressed = true;
        }
      }
      return true;
    }
    if (e.code.startsWith('Digit')) {
      const num = Number(e.code.slice(5));
      if (num >= 1 && num <= QUICK_BAR_WEAPONS.length) {
        const weaponId = QUICK_BAR_WEAPONS[num - 1];
        if (session.selectWeapon(weaponId)) {
          app.placement.applyPostWeaponSelect(weaponId);
        }
      }
      return true;
    }
    if (e.code === 'KeyG') {
      if (app.placement.mode() === 'girder') {
        app.placement.cycleBridge();
      } else {
        session.cycleFuse();
      }
      return true;
    }
    if (e.code === 'KeyR') {
      const mode = app.placement.mode();
      if (mode === 'airstrike' || mode === 'napalm_strike' || mode === 'girder') {
        app.placement.turn(1);
        return true;
      }
    }
    if (e.code === 'Backspace') {
      // one stray press must not end a turn: the banner asks, a second press does it.
      // After the attack there is only the retreat left to give up, so one press will do.
      if (e.repeat || (view.phase !== 'ACTING' && view.phase !== 'TURN_INTRO' && view.phase !== 'RETREAT')) return false;
      if (view.phase === 'RETREAT' || skipAsked(`${view.turnCount}:${view.activeUnitId}`, performance.now())) session.skipTurn();
      else app.matchHud.showSiegeToast('Press again to skip your turn', 'danger');
      return true;
    }
    if (
      e.code === 'Space' &&
      isHumanControlling() &&
      !app.matchHud.isArsenalDrawerOpen() &&
      !app.matchHud.isFortBuildTrayOpen() &&
      app.placement.fort === null
    ) {
      if (isSwimming(view)) {
        jumpTaps.reset(); // held to swim up: see buildInput
      } else if (isHanging(view)) {
        // This press lets go: it never counts towards a backflip
        pendingJump = true;
        jumpTaps.reset();
      } else if (e.shiftKey || heldKeys.has('ShiftLeft') || heldKeys.has('ShiftRight')) {
        // Shift is "crouch": a long jump while walking, a backflip while standing
        pendingJump = true;
        pendingLongJump = true;
        jumpTaps.reset();
      } else {
        const unit = view.getActiveUnit();
        const canHop =
          Boolean(unit?.grounded) &&
          unit?.moveState !== 'knocked' &&
          view.activeTool === null &&
          !view.isCharging &&
          !isAwaitingPick();
        if (jumpTaps.press(performance.now(), canHop) === 'backflip') pendingBackflip = true;
        else pendingJump = true;
      }
      return true;
    }
    return false;
  };

  const keyUp = (e: KeyboardEvent): void => {
    heldKeys.delete(e.code);
    spentKeys.delete(e.code);
    if (e.code === 'KeyF') {
      fireReleaseSuppressed = false;
    }
  };

  /** The window lost focus: nothing stays held. */
  const blur = (): void => {
    app.pointer.over = false; // no edge scrolling while the window is unfocused
    if (app.modes.session?.view.isCharging && isHumanControlling()) {
      app.modes.session.cancelCharge();
    }
    reset();
    app.sound.updateChargeHum(false, 0);
  };

  /** A mouse drag that steers the aim: Behind and FPS views, and the right drag in Side View. */
  const look = (dx: number, dy: number): void => {
    const session = app.modes.session;
    const view = session?.view ?? null;
    if (!session || !view) return;
    const yawSens =
      app.camera.mode === 'fps' ? FPS_DRAG_YAW_SENSITIVITY : BEHIND_DRAG_YAW_SENSITIVITY;
    const pitchSens =
      app.camera.mode === 'fps' ? FPS_DRAG_PITCH_SENSITIVITY : BEHIND_DRAG_PITCH_SENSITIVITY;
    // Side View: only vertical motion aims
    const deltaYaw = app.camera.mode === 'side' ? 0 : -dx * yawSens * app.camera.aimScale;
    const deltaPitch = -dy * pitchSens * app.camera.aimScale;
    if (
      session.mode === 'online' &&
      view.isLocalPlayerControllingTurn() &&
      gunLock.targetId === null && // a locked sight weighs the drag in buildInput
      view.activeTool?.kind !== 'smg' &&
      view.activeTool?.kind !== 'drill'
    ) {
      const active = view.getActiveUnit();
      if (active && active.alive) {
        session.setLocalAim?.(active.aimYaw + deltaYaw, active.aimPitch + deltaPitch);
      }
    } else {
      pendingAimDeltaYaw += deltaYaw;
      pendingAimDeltaPitch += deltaPitch;
    }
  };

  const wheel = (delta: number): void => {
    zoomLeft += delta;
  };

  /** What held keys and the wheel do each frame, after the sim has stepped. */
  const perFrame = (view: ActiveMatchSession['view'], dt: number): void => {
    noteToolEnd(view);
    lookWithArrows(dt);
    turnWithKeys(dt);
    easeZoom(dt);
  };

  /** The ball a gun's sight is locked on. */
  const lockedTargetId = (): string | null => gunLock.targetId;

  // The writes that come from outside
  /** A key the level editor holds down; keyUp lets it go. */
  const holdKey = (code: string): void => {
    heldKeys.add(code);
  };
  /** A tool was dropped with F still down: F must be let go before it fires. */
  const holdFireUntilRelease = (): void => {
    if (heldKeys.has('KeyF')) {
      fireReleaseSuppressed = true;
    }
  };
  /** A new turn: aim movement not yet used belongs to the last one. */
  const dropAimDelta = (): void => {
    pendingAimDeltaYaw = 0;
    pendingAimDeltaPitch = 0;
  };
  /** Online, while not ours to control: a charge held so far no longer counts. */
  const dropOnlineHold = (): void => {
    onlineHoldStartMs = null;
  };
  /** The mouse moved: the rope follows it again. */
  const resumePointing = (): void => {
    pointingPaused = false;
  };
  /** Pointer lock was just gained (see lookDelta). */
  const noteLocked = (): void => {
    pointerLockedAtMs = performance.now();
  };

  // What the match HUD's buttons ask for
  const selectWeapon = (weaponId: WeaponId): void => {
    app.sound.unlock();
    if (!app.modes.session || app.modes.paused || app.endOverlay.isOpen() || !isHumanTurn()) return;
    if (app.modes.session.selectWeapon(weaponId)) {
      app.placement.applyPostWeaponSelect(weaponId);
    }
  };

  const toggleCamera = (): void => {
    app.sound.unlock();
    const view = app.modes.session?.view ?? null;
    if (!view || app.modes.paused || app.endOverlay.isOpen()) return;
    if (app.placement.isTabletopForced(view)) {
      app.camera.setMode('tabletop');
      return;
    }
    app.camera.toggleMode();
  };

  const toggleFps = (): void => {
    app.sound.unlock();
    const view = app.modes.session?.view ?? null;
    if (!view || app.modes.paused || app.endOverlay.isOpen()) return;
    if (app.placement.isTabletopForced(view)) {
      app.camera.setMode('tabletop');
      return;
    }
    app.camera.toggleFps();
  };

  const toggleLook = (): void => {
    app.sound.unlock();
    setFreeLook(!app.camera.freeLook);
  };

  const detachJetpack = (): void => {
    app.sound.unlock();
    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || !isHumanActing()) return;
    if (view.activeTool?.kind === 'jetpack') {
      app.modes.session.detachJetpack();
      holdFireUntilRelease();
    }
  };

  const detachPogo = (): void => {
    app.sound.unlock();
    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || !isHumanActing()) return;
    if (view.activeTool?.kind === 'pogo') {
      app.modes.session.detachPogo();
      holdFireUntilRelease();
    }
  };

  const detachParachute = (): void => {
    app.sound.unlock();
    const view = app.modes.session?.view ?? null;
    if (!app.modes.session || !view || !isHumanActing()) return;
    if (view.activeTool?.kind === 'parachute') {
      app.modes.session.detachParachute();
      holdFireUntilRelease();
    }
  };

  return {
    selectWeapon,
    toggleCamera,
    toggleFps,
    toggleLook,
    detachJetpack,
    detachPogo,
    detachParachute,
    held: heldKeys as ReadonlySet<string>,
    keyDown,
    keyUp,
    blur,
    look,
    wheel,
    buildInput,
    drop,
    perFrame,
    reset,
    cancelCharge,
    setFreeLook,
    canFreeLook,
    skipOwnTurn,
    isHumanTurn,
    isHumanActing,
    isHumanControlling,
    isTargetNeeded,
    isAwaitingPick,
    isHanging,
    isShotgunMidBurst,
    isPointerLocked,
    requestPointerLockSafe,
    exitPointerLockSafe,
    lookDelta,
    lockedTargetId,
    holdKey,
    holdFireUntilRelease,
    dropAimDelta,
    dropOnlineHold,
    resumePointing,
    noteLocked,
  };
}
