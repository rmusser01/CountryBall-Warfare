// Picking a spot on the map (strikes, homing, teleport, girder, fort buildings) and its preview.
import {
  isFortBuildTargetValid,
  pickFortTarget,
  type FortPlacementMode,
} from '../ui/FortTargeting';
import { clickToPlane, sideTeleportTarget } from '../ui/sideControls';
import { isSuperStrikeWeapon, isTabletopForcedWeapon } from '../ui/targetPan';
import { BRIDGE_SHAPE_ORDER, validateBridgePlacement } from '../sim/game/BridgeBuilder';
import { UNIT_COLLISION_RADIUS, type BridgeShape, type MatchView, type Vec3, type WeaponId } from '../sim/game/Types';
import { raycastUnits, raycastVoxels } from '../sim/physics/VoxelRaycast';
import { snapYawToPlane } from '../sim/voxel/StripPlane';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';
import {
  type App,
  PLACEMENT_RAY_MAX_DIST,
  type PlacementMode,
  type PlacementRayHit,
  pointerNdc,
  raycaster,
} from './App';

const AIRSTRIKE_ROTATE_STEP = Math.PI / 6;

export type Placement = ReturnType<typeof createPlacement>;

export function createPlacement(app: App) {
  let airstrikeSweepYaw = 0;
  let bridgeYaw = 0;
  /** The sweep yaw as drawn and sent: Side View runs it along x. */
  const sweepYawFor = (grid: VoxelGrid): number =>
    grid.strip ? snapYawToPlane(airstrikeSweepYaw) : airstrikeSweepYaw;
  let bridgeShapeIdx = 0;
  const getCurrentBridgeShape = (): BridgeShape => BRIDGE_SHAPE_ORDER[bridgeShapeIdx];
  let placementHoverHit: PlacementRayHit | null = null;
  let fortPlacement: FortPlacementMode | null = null;
  let hoveredFortBuildingId: string | null = null;

  const isTabletopForced = (view: MatchView): boolean => {
    return (
      fortPlacement !== null ||
      app.matchHud.isFortBuildTrayOpen() ||
      isTabletopForcedWeapon(view.selectedWeapon, view.grid.strip)
    );
  };

  // Strike weapons are only aimed from overhead; the camera may have been changed during another team's turn.
  const forceTabletopIfNeeded = (view: MatchView): void => {
    if (view.isLocalPlayerControllingTurn() && isTabletopForced(view) && app.camera.mode !== 'tabletop') {
      app.camera.setMode('tabletop');
    }
  };

  const clearFortPlacement = (): void => {
    fortPlacement = null;
    hoveredFortBuildingId = null;
    app.fortRenderer.setBuildPreview(false, null, null, false, null);
    app.matchHud.setFortPlacementMode(null);
  };

  const enterFortPlacement = (mode: FortPlacementMode): void => {
    fortPlacement = mode;
    hoveredFortBuildingId = null;
    app.camera.setMode('tabletop');
    app.matchHud.setFortPlacementMode(mode.mode, mode.mode === 'build' ? mode.kind : null);
    if (app.pointer.at) {
      placementHoverHit = raycastPlacementSurface(app.pointer.at.x, app.pointer.at.y, false);
    }
  };

  const getPlacementMode = (): PlacementMode => {
    if (fortPlacement !== null) return null;
    const view = app.modes.session?.view ?? null;
    if (!app.controls.isHumanActing() || !view || view.activeTool !== null) return null;
    if (view.selectedWeapon === 'airstrike') return 'airstrike';
    if (view.selectedWeapon === 'napalm_strike') return 'napalm_strike';
    if (isSuperStrikeWeapon(view.selectedWeapon)) return 'super_strike';
    if (view.selectedWeapon === 'homing' || view.selectedWeapon === 'falcon') return 'homing';
    if (view.selectedWeapon === 'teleport') return 'teleport';
    if (view.selectedWeapon === 'girder' && !view.bridgeUsedThisTurn) return 'girder';
    return null;
  };

  const raycastPlacementSurface = (
    clientX: number,
    clientY: number,
    includeUnits: boolean,
  ): PlacementRayHit | null => {
    const view = app.modes.session?.view ?? null;
    if (!view) return null;
    const rect = app.diorama.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }

    pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointerNdc, app.diorama.camera);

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

    if (view.grid.strip) {
      // Side View: every click target is a point on the strip's play plane
      const planePoint = clickToPlane(origin, dir, view.grid.planeZ);
      if (!planePoint) return null;
      if (getPlacementMode() === 'teleport') {
        return sideTeleportTarget(view.grid, planePoint);
      }
      return { point: planePoint, normal: { x: 0, y: 1, z: 0 } };
    }

    const voxelHit = raycastVoxels(view.grid, origin, dir, PLACEMENT_RAY_MAX_DIST);

    if (includeUnits) {
      const viewerTeam = view.getViewerTeamIndex();
      const visibleUnits = view.units.filter(
        (u) => u.alive && view.fog.isUnitVisibleToTeam(viewerTeam, u),
      );
      const maxUnitDist = voxelHit.hit ? voxelHit.distance : PLACEMENT_RAY_MAX_DIST;
      const unitHit = raycastUnits(
        visibleUnits,
        origin,
        dir,
        maxUnitDist,
        view.activeUnitId ?? undefined,
      );
      if (unitHit !== null) {
        return {
          point: unitHit.point,
          normal: { x: 0, y: 1, z: 0 },
        };
      }
    }

    return voxelHit.hit ? { point: voxelHit.point, normal: voxelHit.normal } : null;
  };

  const applyPostWeaponSelect = (weaponId?: WeaponId): void => {
    clearFortPlacement();
    app.matchHud.closeFortBuildTray();
    const view = app.modes.session?.view ?? null;
    if (!view) return;
    const targetWeapon = weaponId ?? view.selectedWeapon;
    if (isTabletopForcedWeapon(targetWeapon, view.grid.strip)) {
      app.camera.setMode('tabletop');
      if (app.pointer.at) {
        placementHoverHit = raycastPlacementSurface(
          app.pointer.at.x,
          app.pointer.at.y,
          false,
        );
      }
    }
  };

  /** Aim the preview at what is under the pointer, if a spot is being picked. */
  const hoverAt = (clientX: number, clientY: number): void => {
    const placementMode = getPlacementMode();
    if (fortPlacement !== null && app.controls.isHumanActing()) {
      placementHoverHit = raycastPlacementSurface(clientX, clientY, false);
    } else if (placementMode) {
      placementHoverHit = raycastPlacementSurface(
        clientX,
        clientY,
        placementMode === 'homing',
      );
    }
  };

  /** A left click on the map. True when it used the click. */
  const click = (clientX: number, clientY: number): boolean => {
    const session = app.modes.session;
    const view = session?.view ?? null;
    if (
      fortPlacement !== null &&
      app.controls.isHumanActing() &&
      session &&
      view &&
      view.forts &&
      !view.forts.fortActionUsedThisTurn &&
      !app.controls.isShotgunMidBurst(view)
    ) {
      const hit = raycastPlacementSurface(clientX, clientY, false) ?? placementHoverHit;
      const teamIndex = view.getLocalTeamIndex() ?? view.activeTeamIndex;
      const pick = pickFortTarget(hit?.point ?? null, fortPlacement, view.forts, teamIndex);
      let ok = false;
      if (fortPlacement.mode === 'build' && pick?.kind === 'slot') {
        if (!isFortBuildTargetValid(view, pick.slot, fortPlacement.kind, teamIndex)) {
          return true;
        }
        ok = session.fortBuild(pick.slot.id, fortPlacement.kind);
      } else if (fortPlacement.mode === 'upgrade' && pick?.kind === 'building') {
        ok = session.fortUpgrade(pick.building.id);
      } else if (fortPlacement.mode === 'repair' && pick?.kind === 'building') {
        ok = session.fortRepair(pick.building.id);
      }
      if (ok) {
        if (session.mode === 'local') {
          app.diorama.mesher.syncDirtyChunks(session.view.grid);
        }
        placementHoverHit = null;
        clearFortPlacement();
        app.matchHud.closeFortBuildTray();
        const drained = session.drainEvents?.() ?? [];
        if (drained.length > 0) {
          app.matchScene.handleEvents(drained);
        }
      }
      return true;
    }

    const placementMode = getPlacementMode();
    if (placementMode && session && view) {
      const hit =
        raycastPlacementSurface(clientX, clientY, placementMode === 'homing') ??
        placementHoverHit;
      if (hit) {
        if (placementMode === 'airstrike' || placementMode === 'napalm_strike') {
          const isNapalm = placementMode === 'napalm_strike';
          const fired = isNapalm
            ? session.fireNapalmStrike(hit.point, sweepYawFor(view.grid))
            : session.fireAirstrike(hit.point, sweepYawFor(view.grid));
          if (fired) {
            placementHoverHit = null;
            app.effects.setAirstrikePreview(
              false,
              null,
              sweepYawFor(view.grid),
              view.grid,
              view.waterLevel,
              isNapalm,
            );
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              app.matchScene.handleEvents(drained);
            }
          }
        } else if (placementMode === 'super_strike') {
          const fired = session.fireSuperStrike(hit.point);
          if (fired) {
            placementHoverHit = null;
            app.effects.setSuperStrikePreview(false, null, null);
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              app.matchScene.handleEvents(drained);
            }
          }
        } else if (placementMode === 'homing') {
          session.setHomingTarget(hit.point);
        } else if (placementMode === 'teleport') {
          const teleported = session.executeTeleport(hit.point, hit.normal);
          if (teleported) {
            placementHoverHit = null;
            app.effects.setTeleportPreview(false, null, false);
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              app.matchScene.handleEvents(drained);
            }
          }
        } else if (placementMode === 'girder') {
          const placed = session.placeSteelBridge(hit.point, bridgeYaw, getCurrentBridgeShape());
          if (placed) {
            app.diorama.mesher.syncDirtyChunks(session.view.grid);
            placementHoverHit = null;
            app.effects.setBridgePreview(false, [], false);
            const drained = session.drainEvents?.() ?? [];
            if (drained.length > 0) {
              app.matchScene.handleEvents(drained);
            }
          }
        }
        return true;
      }
    }
    return false;
  };

  const turn = (dir: 1 | -1): void => {
    const mode = getPlacementMode();
    const onStrip = app.modes.session?.view.grid.strip;
    if (mode === 'airstrike' || mode === 'napalm_strike') {
      // Side View: the run is along x, so R flips its direction
      airstrikeSweepYaw = onStrip
        ? -snapYawToPlane(airstrikeSweepYaw)
        : airstrikeSweepYaw + dir * AIRSTRIKE_ROTATE_STEP;
      return;
    }
    if (mode === 'girder') {
      // Side View: the span lies along +x (0) or -x (pi)
      bridgeYaw = onStrip ? (Math.cos(bridgeYaw) >= 0 ? Math.PI : 0) : bridgeYaw + dir * AIRSTRIKE_ROTATE_STEP;
    }
  };

  const cycleBridge = (): void => {
    bridgeShapeIdx = (bridgeShapeIdx + 1) % BRIDGE_SHAPE_ORDER.length;
  };

  /** A new turn starts with the first bridge, pointing the default way. */
  const resetBridge = (): void => {
    bridgeYaw = 0;
    bridgeShapeIdx = 0;
  };

  const resetForMatch = (): void => {
    airstrikeSweepYaw = 0;
    resetBridge();
  };

  /** The previews under the pointer and the homing beacon, each frame. */
  const drawPreviews = (view: MatchView, viewerTeam: number | null): void => {
    // Forts placement preview & hovered building badge illumination
    if (
      fortPlacement !== null &&
      (!app.controls.isHumanActing() ||
        view.forts === null ||
        view.forts.fortActionUsedThisTurn ||
        view.activeTool !== null ||
        view.isCharging ||
        app.controls.isShotgunMidBurst(view))
    ) {
      clearFortPlacement();
    }
    if (fortPlacement !== null && view.forts !== null) {
      placementHoverHit = app.pointer.at
        ? raycastPlacementSurface(app.pointer.at.x, app.pointer.at.y, false)
        : null;
      const fortTeam = view.getLocalTeamIndex() ?? view.activeTeamIndex;
      const pick = pickFortTarget(
        placementHoverHit?.point ?? null,
        fortPlacement,
        view.forts,
        fortTeam,
      );
      if (fortPlacement.mode === 'build') {
        hoveredFortBuildingId = null;
        if (pick?.kind === 'slot') {
          const valid = isFortBuildTargetValid(view, pick.slot, fortPlacement.kind, fortTeam);
          app.fortRenderer.setBuildPreview(
            true,
            pick.slot,
            fortPlacement.kind,
            valid,
            pick.bridgeTargetSlot,
          );
        } else {
          app.fortRenderer.setBuildPreview(false, null, null, false, null);
        }
      } else {
        app.fortRenderer.setBuildPreview(false, null, null, false, null);
        hoveredFortBuildingId = pick?.kind === 'building' ? pick.building.id : null;
      }
    } else {
      hoveredFortBuildingId = null;
      app.fortRenderer.setBuildPreview(false, null, null, false, null);
    }

    app.fortRenderer.sync(view, app.elapsedTime(), viewerTeam, hoveredFortBuildingId);

    // Unified placement previews (Airstrike / Homing Beacon / Teleport Beam)
    const placementMode = getPlacementMode();
    if (placementMode === 'airstrike' || placementMode === 'napalm_strike') {
      placementHoverHit = app.pointer.at
        ? raycastPlacementSurface(app.pointer.at.x, app.pointer.at.y, false)
        : null;
      app.effects.setAirstrikePreview(
        placementHoverHit !== null,
        placementHoverHit?.point ?? null,
        sweepYawFor(view.grid),
        view.grid,
        view.waterLevel,
        placementMode === 'napalm_strike',
      );
    } else {
      app.effects.setAirstrikePreview(
        false,
        null,
        sweepYawFor(view.grid),
        view.grid,
        view.waterLevel,
        false,
      );
    }

    if (placementMode === 'teleport') {
      placementHoverHit = app.pointer.at
        ? raycastPlacementSurface(app.pointer.at.x, app.pointer.at.y, false)
        : null;
      if (placementHoverHit) {
        const check = view.validateTeleportTarget(
          placementHoverHit.point,
          placementHoverHit.normal,
          viewerTeam,
        );
        const previewPos = check.valid
          ? {
              x: check.landingPos.x,
              y: check.landingPos.y - UNIT_COLLISION_RADIUS,
              z: check.landingPos.z,
            }
          : placementHoverHit.point;
        app.effects.setTeleportPreview(true, previewPos, check.valid);
      } else {
        app.effects.setTeleportPreview(false, null, false);
      }
    } else {
      app.effects.setTeleportPreview(false, null, false);
    }

    if (placementMode === 'girder') {
      placementHoverHit = app.pointer.at
        ? raycastPlacementSurface(app.pointer.at.x, app.pointer.at.y, false)
        : null;
      if (placementHoverHit) {
        const check = validateBridgePlacement(
          placementHoverHit.point,
          bridgeYaw,
          getCurrentBridgeShape(),
          view.grid,
          view.waterLevel,
          view.units,
          view.fog,
          view.getActiveUnit()?.teamIndex ?? null,
        );
        app.effects.setBridgePreview(true, check.voxels, check.valid);
      } else {
        app.effects.setBridgePreview(false, [], false);
      }
    } else {
      app.effects.setBridgePreview(false, [], false);
    }

    if (placementMode === 'super_strike' && isSuperStrikeWeapon(view.selectedWeapon)) {
      placementHoverHit = app.pointer.at
        ? raycastPlacementSurface(app.pointer.at.x, app.pointer.at.y, false)
        : null;
      app.effects.setSuperStrikePreview(
        placementHoverHit !== null,
        view.selectedWeapon,
        placementHoverHit?.point ?? null,
        view.grid,
      );
    } else {
      app.effects.setSuperStrikePreview(false, null, null);
    }

    if (placementMode === null && fortPlacement === null) {
      placementHoverHit = null;
    }

    let homingBeaconPos: Vec3 | null = null;
    if (
      fortPlacement === null &&
      app.controls.isHumanActing() &&
      view.activeTool === null &&
      (view.selectedWeapon === 'homing' || view.selectedWeapon === 'falcon') &&
      view.homingTarget
    ) {
      homingBeaconPos = view.homingTarget;
    } else if (app.controls.lockedTargetId() !== null && app.controls.isHumanActing()) {
      homingBeaconPos = view.units.find((u) => u.id === app.controls.lockedTargetId())?.pos ?? null;
    } else if (view.phase === 'RESOLVING') {
      const homingProj = view.projectiles.find((p) => p.homingTarget);
      if (
        homingProj?.homingTarget &&
        (viewerTeam === null || view.fog.isPointVisible(viewerTeam, homingProj.homingTarget))
      ) {
        homingBeaconPos = homingProj.homingTarget;
      }
      if (!homingBeaconPos) {
        const falconCritter = view.activeCritters.find(
          (c) => c.kind === 'falcon' && c.targetPos,
        );
        if (
          falconCritter?.targetPos &&
          (viewerTeam === null ||
            falconCritter.ownerTeamIndex === viewerTeam ||
            view.fog.isPointVisible(viewerTeam, falconCritter.targetPos))
        ) {
          homingBeaconPos = falconCritter.targetPos;
        }
      }
    }
    app.effects.setHomingBeacon(homingBeaconPos !== null, homingBeaconPos);
  };

  /** The Fort Build Tray's three kinds of card. */
  const chooseFort = (action: FortPlacementMode): void => {
    app.sound.unlock();
    const view = app.modes.session?.view ?? null;
    if (
      !app.modes.session ||
      !view ||
      !app.controls.isHumanActing() ||
      !view.forts ||
      view.forts.fortActionUsedThisTurn ||
      view.activeTool !== null ||
      view.isCharging ||
      app.controls.isShotgunMidBurst(view)
    ) {
      return;
    }
    enterFortPlacement(action);
  };

  const fortTray = (open: boolean): void => {
    if (open) {
      app.camera.setMode('tabletop');
    } else {
      clearFortPlacement();
    }
  };

  return {
    chooseFort,
    fortTray,
    mode: getPlacementMode,
    get fort(): FortPlacementMode | null {
      return fortPlacement;
    },
    enterFort: enterFortPlacement,
    clearFort: clearFortPlacement,
    /** Forget the spot under the pointer. */
    clearHover: (): void => {
      placementHoverHit = null;
    },
    hoverAt,
    click,
    turn,
    cycleBridge,
    resetBridge,
    resetForMatch,
    getCurrentBridgeShape,
    isTabletopForced,
    forceTabletopIfNeeded,
    applyPostWeaponSelect,
    drawPreviews,
  };
}
