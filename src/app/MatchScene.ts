// What a match looks like: the balls, deaths and graves, and what each frame and sim event draws.
// It also resets what a new turn resets.
import * as THREE from 'three';
import { CountryballMesh } from '../render/CountryballMesh';
import { FIREWORK_DELAYS, ropeRingHold } from '../render/EffectsRenderer';
import { getFlagPalette } from '../render/FlagCanvas';
import { DEATH_EYES_SECONDS, type GraveLook } from '../render/GraveField';
import { NameplateSprite, nameplateScale } from '../render/NameplateSprite';
import { assetUrl } from '../net/TeamLibraryFormat';
import { clamp, getAimDirection } from '../sim/core/math';
import {
  BALL_SCALE,
  fullHp,
  UNIT_COLLISION_RADIUS,
  type MatchView,
  type SimEvent,
  type TeamConfig,
  type Vec3,
} from '../sim/game/Types';
import { GUNS, WEAPONS } from '../sim/game/Weapons';
import { raycastUnits, raycastVoxels } from '../sim/physics/VoxelRaycast';
import { hasRoofOverhead } from '../sim/voxel/VoxelGrid';
import { loadShotGhost, saveShotGhost } from '../storage/ShotGhostPrefs';
import { loadPhrasesMuted } from '../ui/PhraseMenu';
import { visibleRadarScan } from '../ui/RadarOverlay';
import type { App } from './App';

const SNIPER_RANGE_MAX_DIST = GUNS.sniper.range;
const FPS_EYE_OFFSET_Y = 0.35;

interface UnitVisual {
  mesh: CountryballMesh;
  nameplate: NameplateSprite;
}

function graveLook(team: TeamConfig | undefined, nationId: string): GraveLook {
  return {
    style: team?.graveStyle ?? 'headstone',
    nationId,
    ...(team?.media?.grave && { pictureUrl: assetUrl(team.media.grave) }),
    ...(team?.media?.flag && { flagUrl: assetUrl(team.media.flag) }),
  };
}

export type MatchScene = ReturnType<typeof createMatchScene>;

export function createMatchScene(app: App) {
  const unitGroup = new THREE.Group();
  unitGroup.name = 'units-root';
  app.diorama.scene.add(unitGroup);

  const unitVisuals = new Map<string, UnitVisual>();
  // Deaths handled this match (render-only): X eyes -> poof + grave drop -> thud + ghost
  const deathAnims = new Map<string, { t: number; drowned: boolean; poofed: boolean; pos: Vec3; viewer: number | null }>();

  let lastViewerTeamIndex: number | null = null;
  let shotGhostOn = loadShotGhost();

  const disposeUnitVisuals = (): void => {
    for (const visual of unitVisuals.values()) {
      unitGroup.remove(visual.mesh.root);
      unitGroup.remove(visual.nameplate.sprite);
      visual.mesh.dispose();
      visual.nameplate.dispose();
    }
    unitVisuals.clear();
    // Always called next to effects.clear(): graves and death timelines are per match
    app.graveField.clear();
    deathAnims.clear();
  };

  const syncAllUnitVisuals = (
    time: number,
    activeUnitOpacity: number,
    hideActiveIndicators = false,
    viewerTeam: number | null = null,
  ): void => {
    const view = app.modes.session?.view ?? null;
    if (!view) return;
    const activeBuffs = {
      overcharge: view.damageMultiplier > 1,
      lowGravity: view.lowGravityActive,
    };

    const viewH = app.diorama.canvas.clientHeight || window.innerHeight || 1;
    const presentIds = new Set<string>();
    for (const unit of view.units) {
      presentIds.add(unit.id);
      let visual = unitVisuals.get(unit.id);
      if (!visual) {
        const teamColor = view.teams[unit.teamIndex]?.color ?? '#ffffff';
        const mesh = new CountryballMesh(unit.nationId, teamColor, BALL_SCALE, unit.skin);
        const nameplate = new NameplateSprite(unit.name, unit.hp, teamColor, fullHp(unit));
        unitGroup.add(mesh.root);
        unitGroup.add(nameplate.sprite);
        visual = { mesh, nameplate };
        unitVisuals.set(unit.id, visual);
      }

      if (unit.alive && deathAnims.delete(unit.id)) app.graveField.lift(unit.id); // back on the range
      const dying = deathAnims.get(unit.id);
      if (!unit.alive && dying && !dying.drowned && dying.t < DEATH_EYES_SECONDS) {
        visual.mesh.sync({ ...unit, alive: true, eyeState: 'dead' }, false, time, 1, true, {
          overcharge: false,
          lowGravity: false,
        });
        visual.nameplate.sprite.visible = false;
        continue;
      }

      const visibleByFog = view.fog.isUnitVisibleToTeam(viewerTeam, unit);
      if (!unit.alive || !visibleByFog) {
        visual.mesh.root.visible = false;
        visual.nameplate.sprite.visible = false;
        continue;
      }

      const isActive = unit.id === view.activeUnitId;
      const opacity = isActive ? activeUnitOpacity : 1.0;
      visual.mesh.sync(
        unit,
        isActive,
        time,
        opacity,
        isActive && hideActiveIndicators,
        activeBuffs,
      );

      // Seen from above, your own name tag and marker would sit right on the aim arrow
      const ownAim =
        isActive &&
        app.camera.mode === 'tabletop' &&
        view.phase === 'ACTING' &&
        view.isLocalPlayerControllingTurn() &&
        !app.controls.isTargetNeeded();
      if (ownAim) visual.mesh.hideMarker();
      const showNameplate = !(isActive && hideActiveIndicators) && !ownAim;
      visual.nameplate.sprite.visible = showNameplate;
      if (showNameplate) {
        visual.nameplate.update(unit.hp, isActive, time, unit.pendingDamage);
        visual.nameplate.sprite.position.set(
          unit.pos.x,
          unit.pos.y + unit.capsuleHeight - UNIT_COLLISION_RADIUS + 0.25,
          unit.pos.z,
        );
        const plate = visual.nameplate;
        // The same size on screen in the scope as out of it, or it hides what is above the ball
        const plateK = app.camera.aimScale * nameplateScale(
          app.diorama.camera.position.distanceTo(plate.sprite.position) / app.camera.aimScale,
          app.diorama.camera.fov,
          viewH,
        );
        plate.setScale(plateK);
        visual.mesh.setIndicatorLift(1.8 * (plateK - 1));
      }
    }

    for (const [unitId, visual] of unitVisuals) {
      if (!presentIds.has(unitId)) {
        visual.mesh.root.visible = false;
        visual.nameplate.sprite.visible = false;
      }
    }
  };

  const isSimEventVisuallyRevealed = (ev: SimEvent, viewerTeam: number | null): boolean => {
    const view = app.modes.session?.view ?? null;
    if (!view || viewerTeam === null) return true;
    switch (ev.type) {
      case 'EXPLOSION':
      case 'SPLASH':
      case 'MINE_TRIGGERED':
      case 'CRATE_COLLECTED':
      case 'BOUNCE':
      case 'JUMP':
      case 'HOLY_CHOIR':
      case 'POLAND_ROCKET_APEX':
      case 'FIRE_SHATTER':
      case 'GAS_RELEASE':
      case 'STICKY_ATTACH':
      case 'CRITTER_HOP':
      case 'CRITTER_WING_DEPLOY':
      case 'CRITTER_LAUNCH':
      case 'BRIDGE_PLACED':
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'BUFF_ACTIVATED': {
        if (ev.teamIndex === viewerTeam) return true;
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'DISASTER_WARNING':
        return ev.ownerTeamIndex === viewerTeam || view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'OBELISK_SLAM':
      case 'LASER_TICK':
      case 'BOMB_EMBEDDED':
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'EARTHQUAKE_TICK':
      case 'NUKE_DETONATED':
      case 'FORT_KEEP_DESTROYED':
      case 'FORT_WONDER_TICK':
        return true;
      case 'FORT_DEPOT_RESUPPLY':
        return ev.teamIndex === viewerTeam;
      case 'FORT_BUILDING_BUILT':
      case 'FORT_BUILDING_REPAIRED':
      case 'FORT_BUILDING_DAMAGED':
      case 'FORT_BUILDING_COLLAPSED':
        return ev.teamIndex === viewerTeam || view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'FORT_TURRET_FIRE':
        return (
          ev.teamIndex === viewerTeam ||
          view.fog.isPointVisible(viewerTeam, ev.from) ||
          view.fog.isPointVisible(viewerTeam, ev.targetPos)
        );
      case 'SHOTGUN_TRACE':
      case 'SNIPER_TRACE':
      case 'SMG_TRACE':
        return (
          view.fog.isPointVisible(viewerTeam, ev.from) ||
          view.fog.isPointVisible(viewerTeam, ev.to)
        );
      case 'TELEPORT': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return (
          view.fog.isPointVisible(viewerTeam, ev.from) ||
          view.fog.isPointVisible(viewerTeam, ev.to)
        );
      }
      case 'TOOL_TICK':
      case 'MELEE_STRIKE': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'BAT_SWING':
        return view.fog.isPointVisible(viewerTeam, ev.pos);
      case 'FIRE_TICK':
      case 'POISON_TICK':
      case 'CHUTE_DEPLOYED':
      case 'UNIT_THAWED': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return u
          ? view.fog.isUnitVisibleToTeam(viewerTeam, u)
          : view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      case 'UNIT_DAMAGED':
      case 'UNIT_DROWNED':
      case 'SPEECH': {
        const u = view.units.find((unit) => unit.id === ev.unitId);
        if (u && u.teamIndex === viewerTeam) return true;
        return u
          ? view.fog.isPointVisible(viewerTeam, u.pos)
          : ev.type !== 'SPEECH' && view.fog.isPointVisible(viewerTeam, ev.pos);
      }
      default:
        return true;
    }
  };

  const processSimEvents = (events: readonly SimEvent[]): void => {
    if (events.length === 0) return;

    const view = app.modes.session?.view ?? null;
    const viewerTeam = view ? view.getViewerTeamIndex() : null;
    const visibleEvents =
      viewerTeam === null
        ? events
        : events.filter((ev) => isSimEventVisuallyRevealed(ev, viewerTeam));

    app.effects.handleEvents(visibleEvents);
    app.fortRenderer.handleEvents(visibleEvents);
    app.sound.handleEvents(visibleEvents, view?.config.teams);

    let fortTerrainDirty = false;
    for (const ev of events) {
      if (
        ev.type === 'FORT_BUILDING_BUILT' ||
        ev.type === 'FORT_BUILDING_REPAIRED' ||
        ev.type === 'FORT_BUILDING_COLLAPSED' ||
        ev.type === 'FORT_KEEP_DESTROYED'
      ) {
        fortTerrainDirty = true;
      }

      if (ev.type === 'TURN_STARTED') {
        app.modes.clearCpuThinking();
        app.placement.clearHover();
        app.placement.clearFort();
        app.matchHud.closeFortBuildTray();
        app.effects.setSuperStrikePreview(false, null, null);
        app.placement.resetBridge();
        app.controls.dropAimDelta();
        if (view) app.placement.forceTabletopIfNeeded(view);
        continue;
      }

      if (!isSimEventVisuallyRevealed(ev, viewerTeam)) {
        continue;
      }

      switch (ev.type) {
        case 'JUMP': {
          if (ev.flipUnitId) unitVisuals.get(ev.flipUnitId)?.mesh.playBackflip();
          break;
        }
        case 'EXPLOSION': {
          app.camera.focusExplosion(ev.pos);
          const shake = ev.radius >= 10 ? 1.6 : clamp(ev.radius * 0.16, 0.38, 1.25);
          app.camera.addShake(shake);
          app.graveField.knock(ev.pos, ev.radius);
          break;
        }
        case 'EARTHQUAKE_TICK': {
          app.camera.addShake(0.35);
          break;
        }
        case 'OBELISK_SLAM': {
          app.camera.addShake(0.8);
          break;
        }
        case 'BOMB_EMBEDDED': {
          app.camera.addShake(0.2);
          break;
        }
        case 'NUKE_DETONATED': {
          app.camera.addShake(1.2);
          break;
        }
        case 'FORT_BUILDING_COLLAPSED': {
          if (ev.kind !== 'keep') {
            app.camera.addShake(0.9);
          }
          break;
        }
        case 'FORT_KEEP_DESTROYED': {
          app.camera.addShake(1.5);
          app.matchHud.markKeepDestroyed(ev.teamIndex);
          const teamName = view?.teams[ev.teamIndex]?.name ?? `Team ${ev.teamIndex + 1}`;
          app.matchHud.showSiegeToast(`${teamName} KEEP DESTROYED!`, 'danger');
          break;
        }
        case 'FORT_WONDER_TICK': {
          const teamName = view?.teams[ev.teamIndex]?.name ?? `Team ${ev.teamIndex + 1}`;
          const msg =
            ev.turnsLeft > 0
              ? `${teamName} WONDER · ${ev.turnsLeft} TURNS TO VICTORY!`
              : `${teamName} WONDER VICTORY!`;
          app.matchHud.showSiegeToast(msg, 'gold');
          break;
        }
        case 'FORT_DEPOT_RESUPPLY': {
          const names = ev.weaponIds.map((id) => WEAPONS[id]?.shortName ?? WEAPONS[id]?.name ?? id);
          if (names.length > 0) {
            app.matchHud.showSiegeToast(`Supply Depot: +${names.join(', ')}`, 'info');
          }
          break;
        }
        case 'UNIT_DAMAGED':
        case 'UNIT_DROWNED': {
          if ((ev.type === 'UNIT_DROWNED' || ev.killed) && !deathAnims.has(ev.unitId)) {
            deathAnims.set(ev.unitId, {
              t: 0,
              drowned: ev.type === 'UNIT_DROWNED',
              poofed: false,
              pos: { ...ev.pos },
              viewer: viewerTeam, // the viewer who saw the kill; the poof lands 0.3 s later, possibly after the turn switched
            });
          }
          break;
        }
        case 'WEAPON_FIRED': {
          if (view) app.shotGhost.fired(ev.unitId, ev.weaponId, view.turnCount);
          break;
        }
        case 'SPEECH': {
          // muting hides what other players say, never your own or the balls' own chatter
          if (ev.phrase && loadPhrasesMuted()) {
            const speaker = view?.units.find((u) => u.id === ev.unitId);
            if (speaker?.teamIndex !== app.modes.onlineLocalTeamIndex) break;
          }
          app.speechBubbles.push(ev.unitId, ev.text, ev.teamColor);
          // the bubble of an off-screen ball can end up behind the HUD, so say it up top too
          if (ev.phrase) {
            const speaker = view?.units.find((u) => u.id === ev.unitId);
            const team = speaker && view?.teams[speaker.teamIndex];
            if (team) app.matchHud.showSiegeToast(`${team.name}: ${ev.text}`);
          }
          break;
        }
        default:
          break;
      }
    }

    if (fortTerrainDirty && view) {
      app.diorama.mesher.syncDirtyChunks(view.grid);
    }
  };

  // Ghosts spawned under the sea would never visibly clear it
  const surfacePos = (pos: { x: number; y: number; z: number }, waterLevel: number) => ({
    x: pos.x,
    y: Math.max(pos.y, waterLevel),
    z: pos.z,
  });

  const updateDeathsAndGraves = (view: MatchView, dt: number): void => {
    const viewer = view.getViewerTeamIndex();
    let fireworks = false;
    for (const [unitId, anim] of deathAnims) {
      anim.t += dt;
      // A ball off the map is gone at once, so its fireworks don't wait for the X eyes
      if (anim.poofed || (!anim.drowned && anim.t < DEATH_EYES_SECONDS)) continue;
      anim.poofed = true;
      const unit = view.units.find((u) => u.id === unitId);
      const palette = unit ? getFlagPalette(unit.nationId) : [];
      const teamColor = (unit && view.teams[unit.teamIndex]?.color) || '#ffffff';
      const colors = palette.length > 0 ? palette : [teamColor, '#ffffff'];
      if (anim.drowned) {
        const pos = surfacePos(anim.pos, view.waterLevel);
        app.effects.spawnFireworksVfx(pos, colors);
        app.effects.spawnGhostVfx(pos);
        fireworks = true;
        continue;
      }
      app.effects.spawnDeathPoofVfx(anim.pos, colors);
      app.sound.playDeathPoof();
      const look = unit && graveLook(view.config.teams[unit.teamIndex], unit.nationId);
      if (!app.graveField.add(unitId, anim.pos, view.grid, view.waterLevel, true, look, anim.viewer)) {
        app.effects.spawnGhostVfx(surfacePos(anim.pos, view.waterLevel));
      }
    }

    if (fireworks) app.sound.playFireworks(FIREWORK_DELAYS); // once, however many balls the sea took this frame

    // Deaths the viewer never saw (e.g. in fog) get a quiet grave once their spot is visible
    for (const unit of view.units) {
      if (
        !unit.alive &&
        !deathAnims.has(unit.id) &&
        !app.graveField.has(unit.id) &&
        (viewer === null || view.fog.isPointVisible(viewer, unit.pos))
      ) {
        const look = graveLook(view.config.teams[unit.teamIndex], unit.nationId);
        app.graveField.add(unit.id, unit.pos, view.grid, view.waterLevel, false, look, viewer);
        // Handled once, so a grave knocked away and sunk does not pop back at the death spot
        deathAnims.set(unit.id, { t: DEATH_EYES_SECONDS, drowned: false, poofed: true, pos: { ...unit.pos }, viewer });
      }
    }

    app.graveField.syncVisibility(viewer, (p) => view.fog.isPointVisible(viewer, p));

    for (const { pos } of app.graveField.update(dt, view.grid, view.waterLevel).landed) {
      app.effects.spawnGhostVfx(pos);
      app.sound.playGraveThud();
      app.camera.addShake(0.15);
    }
  };

  /** Draw one frame of the match. `frozen` holds the effects still (a paused local match). */
  const draw = (view: MatchView, dt: number, frozen: boolean): void => {
    // Incremental dirty chunk meshing after explosions
    app.diorama.mesher.syncDirtyChunks(view.grid);

    // Continuous charge hum audio
    // `paused`, not `frozen`: an online match plays on behind the pause menu, but its hum stops
    const humActive =
      !app.modes.paused && !app.endOverlay.isOpen() && view.phase === 'ACTING' && view.isCharging;
    app.sound.updateChargeHum(humActive, view.chargeRatio);

    // Water level, Fog of War GPU texture & hybrid camera update
    app.diorama.setWaterLevel(view.waterLevel);
    const viewerTeam = view.getViewerTeamIndex();
    const fogGrid = viewerTeam !== null ? view.fog.getGrid(viewerTeam) : null;
    if (viewerTeam !== lastViewerTeamIndex) {
      lastViewerTeamIndex = viewerTeam;
      app.diorama.fogTexture.setEnabled(viewerTeam !== null);
      app.diorama.fogTexture.resetImmediate(fogGrid);
    } else {
      app.diorama.fogTexture.setEnabled(viewerTeam !== null);
      app.diorama.fogTexture.update(fogGrid, dt);
    }

    // First person sees too little to pick a target (homing, falcon): pick it from above
    if (app.camera.mode === 'fps' && app.controls.isTargetNeeded()) app.camera.setMode('tabletop');
    if (!app.controls.canFreeLook()) app.controls.setFreeLook(false);
    app.camera.setFreeTarget(app.controls.isAwaitingPick());
    if (app.camera.mode === 'side') {
      app.camera.setSideInset(app.matchHud.leftPanelShare());
      // the rope's anchor while hanging, else the hold the ring marks
      const hung = app.controls.isHanging(view) && view.activeTool?.kind === 'rope' ? view.activeTool.pivots[0] : null;
      app.camera.setRopePoint(hung ?? ropeRingHold(view)?.point ?? null);
    }
    const { activeUnitOpacity, hideActiveIndicators, fpsActive } = app.camera.update(
      app.diorama.camera,
      view,
      view.grid,
      dt,
    );

    // Strict Tabletop-only Roof-Cutaway (MUST be false in FPS, Behind-the-Ball, and Setup)
    const active = view.getActiveUnit();
    const cutawayAllowed =
      app.camera.mode === 'tabletop' &&
      !fpsActive &&
      active !== null &&
      active.alive &&
      view.fog.isUnitVisibleToTeam(viewerTeam, active) &&
      (hasRoofOverhead(view.grid, active.pos) || app.camera.sightBlocked);
    app.diorama.fogTexture.setCutaway(cutawayAllowed, active?.pos);

    // Sync countryball meshes, nameplates, projectiles, mines, crates, aim arrow & VFX
    syncAllUnitVisuals(app.elapsedTime(), activeUnitOpacity, hideActiveIndicators, viewerTeam);
    app.effects.syncEntities(view, app.elapsedTime(), fpsActive, viewerTeam, app.camera.aimScale);

    app.placement.drawPreviews(view, viewerTeam);

    app.effects.update(frozen ? 0 : dt);
    app.shotGhost.update(view, shotGhostOn);
    app.fortRenderer.update(frozen ? 0 : dt);
    updateDeathsAndGraves(view, frozen ? 0 : dt);

    // Live FPS Sniper target distance raycast (up to 105 voxels)
    let fpsTargetDistance: number | null = null;
    if (fpsActive && view.selectedWeapon === 'sniper' && active && active.alive) {
      const eyeOrigin: Vec3 = {
        x: active.pos.x,
        y: active.pos.y + FPS_EYE_OFFSET_Y,
        z: active.pos.z,
      };
      const aimDir = getAimDirection(active.aimYaw, active.aimPitch);
      const voxelHit = raycastVoxels(view.grid, eyeOrigin, aimDir, SNIPER_RANGE_MAX_DIST);
      const visibleUnits = view.units.filter(
        (u) => u.alive && view.fog.isUnitVisibleToTeam(viewerTeam, u),
      );
      const maxUnitDist = voxelHit.hit ? voxelHit.distance : SNIPER_RANGE_MAX_DIST;
      const unitHit = raycastUnits(visibleUnits, eyeOrigin, aimDir, maxUnitDist, active.id);
      if (unitHit !== null) {
        fpsTargetDistance = unitHit.distance;
      } else if (voxelHit.hit) {
        fpsTargetDistance = voxelHit.distance;
      }
    }

    // HUD & screen-projected speech bubbles
    app.matchHud.setViewYaw(app.camera.getCameraYaw());
    app.matchHud.update(
      view,
      app.camera.mode,
      app.sound.isMuted(),
      fpsActive,
      fpsTargetDistance,
      app.placement.getCurrentBridgeShape(),
      app.lobby.netStatus(),
      app.camera.freeLook,
      app.camera.scopeZoom,
    );
    const viewW = app.diorama.canvas.clientWidth || window.innerWidth || 1;
    const viewH = app.diorama.canvas.clientHeight || window.innerHeight || 1;
    const radarScan = visibleRadarScan(view, viewerTeam);
    app.radarOverlay.update(
      radarScan,
      app.diorama.camera,
      viewW,
      viewH,
      radarScan && radarScan.pings.length > 0 ? app.matchHud.panelRects() : [],
    );
    app.speechBubbles.update(
      frozen ? 0 : dt,
      view.units,
      app.diorama.camera,
      viewW,
      viewH,
      (u) => view.fog.isUnitVisibleToTeam(viewerTeam, u),
    );
  };

  return {
    handleEvents: processSimEvents,
    draw,
    /** Balls, death animations and graves are per match. */
    clear: disposeUnitVisuals,
    syncUnits: syncAllUnitVisuals,
    /** The fog was just set up for this team: draw() need not reset it again. */
    noteViewerTeam: (viewerTeam: number | null): void => {
      lastViewerTeamIndex = viewerTeam;
    },
    get shotGhostOn(): boolean {
      return shotGhostOn;
    },
    setShotGhost: (on: boolean): void => {
      shotGhostOn = on;
      saveShotGhost(on);
    },
  };
}
