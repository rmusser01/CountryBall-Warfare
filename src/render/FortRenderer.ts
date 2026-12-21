import * as THREE from 'three';
import {
  TEAM_COLORS,
  type ConstructibleFortKind,
  type FortBuildingKind,
  type FortBuildingState,
  type FortSlotState,
  type MatchView,
  type SimEvent,
  type Vec3,
} from '../sim/game/Types';
import { FORT_BUILDING_DEFS } from '../sim/game/FortBlueprints';
import { GRAVITY } from '../sim/physics/PhysicsStepper';

const BADGE_WIDTH = 256;
const BADGE_HEIGHT = 96;
const BADGE_WORLD_WIDTH = 5.4;
const BADGE_WORLD_HEIGHT = 2.02;
const MAX_TRANSIENT_EFFECTS = 160;
const TURRET_AIM_HOLD_SECONDS = 2.5;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

interface SlotPadVisual {
  group: THREE.Group;
  ring: THREE.Mesh;
  innerRing: THREE.Mesh;
  destroyedCross: THREE.Group;
  ringMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
  phase: number;
}

interface BuildingAccentVisual {
  kind: FortBuildingKind;
  group: THREE.Group;
  disposables: Array<{ dispose(): void }>;
  pennantPivot?: THREE.Group;
  pennantMesh?: THREE.Mesh;
  barrelPivot?: THREE.Group;
  barrelPitchPivot?: THREE.Group;
  wonderHalo?: THREE.Mesh;
  wonderCore?: THREE.Mesh;
  wonderHaloMat?: THREE.MeshBasicMaterial;
  wonderCoreMat?: THREE.MeshBasicMaterial;
  watchBeacon?: THREE.Mesh;
  watchBeaconMat?: THREE.MeshBasicMaterial;
  phase: number;
}

interface BuildingBadgeVisual {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  texture: THREE.CanvasTexture | null;
  lastStateKey: string;
}

interface TransientEffect {
  object: THREE.Object3D;
  age: number;
  lifetime: number;
  step: (dt: number, progress: number) => void;
  disposeResources?: () => void;
}

function hashPhase(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return (Math.abs(h) % 628) * 0.01;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function createBadgeCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  if (!canvas) return null;
  canvas.width = width;
  canvas.height = height;
  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  return { canvas, ctx };
}

/**
 * Renders Forts Siege 3D tactical overlays, building accents, cached world badges,
 * hover build/bridge ghost previews, and transient siege VFX with strict GPU disposal
 * and zero-spoiler Fog-of-War gating.
 */
export class FortRenderer {
  readonly group: THREE.Group;
  readonly padGroup: THREE.Group;
  readonly accentGroup: THREE.Group;
  readonly badgeGroup: THREE.Group;
  readonly previewGroup: THREE.Group;
  readonly vfxGroup: THREE.Group;

  private readonly sharedDisposables: Array<{ dispose(): void }> = [];
  private readonly slotVisuals = new Map<string, SlotPadVisual>();
  private readonly accentVisuals = new Map<string, BuildingAccentVisual>();
  private readonly badgeVisuals = new Map<string, BuildingBadgeVisual>();
  private readonly transientEffects: TransientEffect[] = [];
  private readonly turretAimTargets = new Map<string, { targetPos: Vec3; timer: number }>();

  // Shared geometries
  private readonly padRingGeo: THREE.RingGeometry;
  private readonly padInnerRingGeo: THREE.RingGeometry;
  private readonly padCrossBarGeo: THREE.BoxGeometry;
  private readonly unitBoxGeo: THREE.BoxGeometry;
  private readonly unitBoxEdgesGeo: THREE.EdgesGeometry;
  private readonly unitSphereGeo: THREE.SphereGeometry;
  private readonly unitCylinderGeo: THREE.CylinderGeometry;
  private readonly shockwaveRingGeo: THREE.RingGeometry;
  private readonly flagpoleGeo: THREE.CylinderGeometry;
  private readonly flagFinialGeo: THREE.SphereGeometry;
  private readonly pennantGeo: THREE.BoxGeometry;
  private readonly turretBaseGeo: THREE.CylinderGeometry;
  private readonly turretHeadGeo: THREE.BoxGeometry;
  private readonly turretBarrelGeo: THREE.CylinderGeometry;
  private readonly turretMuzzleGeo: THREE.TorusGeometry;
  private readonly wonderHaloGeo: THREE.TorusGeometry;
  private readonly wonderCoreGeo: THREE.OctahedronGeometry;
  private readonly watchMastGeo: THREE.CylinderGeometry;
  private readonly watchBeaconGeo: THREE.OctahedronGeometry;

  // Shared materials
  private readonly matPadCross: THREE.MeshBasicMaterial;
  private readonly matIron: THREE.MeshStandardMaterial;
  private readonly matSteel: THREE.MeshStandardMaterial;
  private readonly matDarkSteel: THREE.MeshStandardMaterial;
  private readonly matGoldFinial: THREE.MeshStandardMaterial;
  private readonly matRubbleRock: THREE.MeshStandardMaterial;
  private readonly matRubbleDark: THREE.MeshStandardMaterial;

  // Build preview meshes & materials
  private readonly previewBoxMesh: THREE.Mesh;
  private readonly previewWireMesh: THREE.LineSegments;
  private readonly previewFillMat: THREE.MeshBasicMaterial;
  private readonly previewWireMat: THREE.LineBasicMaterial;
  private readonly previewBridgeMesh: THREE.Mesh;
  private readonly previewBridgeWire: THREE.LineSegments;
  private readonly previewBridgeFillMat: THREE.MeshBasicMaterial;
  private readonly previewBridgeWireMat: THREE.LineBasicMaterial;

  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private disposed = false;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'fort-renderer-root';

    this.padGroup = new THREE.Group();
    this.padGroup.name = 'fort-pads';
    this.accentGroup = new THREE.Group();
    this.accentGroup.name = 'fort-accents';
    this.badgeGroup = new THREE.Group();
    this.badgeGroup.name = 'fort-badges';
    this.previewGroup = new THREE.Group();
    this.previewGroup.name = 'fort-preview';
    this.previewGroup.visible = false;
    this.vfxGroup = new THREE.Group();
    this.vfxGroup.name = 'fort-vfx';

    this.group.add(
      this.padGroup,
      this.accentGroup,
      this.badgeGroup,
      this.previewGroup,
      this.vfxGroup,
    );

    // Shared geometries
    this.padRingGeo = this.track(new THREE.RingGeometry(2.15, 2.75, 8));
    this.padInnerRingGeo = this.track(new THREE.RingGeometry(1.4, 1.68, 8));
    this.padCrossBarGeo = this.track(new THREE.BoxGeometry(3.8, 0.08, 0.45));
    this.unitBoxGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    this.unitBoxEdgesGeo = this.track(new THREE.EdgesGeometry(this.unitBoxGeo));
    this.unitSphereGeo = this.track(new THREE.SphereGeometry(1, 10, 8));
    this.unitCylinderGeo = this.track(new THREE.CylinderGeometry(1, 1, 1, 10));
    this.shockwaveRingGeo = this.track(new THREE.RingGeometry(0.72, 1.0, 24));

    this.flagpoleGeo = this.track(new THREE.CylinderGeometry(0.11, 0.14, 4.4, 8));
    this.flagFinialGeo = this.track(new THREE.SphereGeometry(0.24, 8, 8));
    this.pennantGeo = this.track(new THREE.BoxGeometry(2.1, 1.15, 0.08));

    this.turretBaseGeo = this.track(new THREE.CylinderGeometry(1.05, 1.25, 0.7, 10));
    this.turretHeadGeo = this.track(new THREE.BoxGeometry(1.35, 0.9, 1.45));
    this.turretBarrelGeo = this.track(new THREE.CylinderGeometry(0.18, 0.24, 2.5, 10));
    this.turretMuzzleGeo = this.track(new THREE.TorusGeometry(0.22, 0.06, 6, 12));

    this.wonderHaloGeo = this.track(new THREE.TorusGeometry(2.1, 0.16, 8, 28));
    this.wonderCoreGeo = this.track(new THREE.OctahedronGeometry(0.75, 0));

    this.watchMastGeo = this.track(new THREE.CylinderGeometry(0.08, 0.1, 1.4, 6));
    this.watchBeaconGeo = this.track(new THREE.OctahedronGeometry(0.38, 0));

    // Shared materials
    this.matPadCross = this.track(
      new THREE.MeshBasicMaterial({
        color: '#1f2937',
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      }),
    );
    this.matIron = this.track(
      new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.5, metalness: 0.55 }),
    );
    this.matSteel = this.track(
      new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.38, metalness: 0.65 }),
    );
    this.matDarkSteel = this.track(
      new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.45, metalness: 0.6 }),
    );
    this.matGoldFinial = this.track(
      new THREE.MeshStandardMaterial({
        color: '#fbbf24',
        emissive: '#78350f',
        emissiveIntensity: 0.25,
        roughness: 0.25,
        metalness: 0.7,
      }),
    );
    this.matRubbleRock = this.track(
      new THREE.MeshStandardMaterial({ color: '#78716c', roughness: 0.92, metalness: 0.05 }),
    );
    this.matRubbleDark = this.track(
      new THREE.MeshStandardMaterial({ color: '#44403c', roughness: 0.94, metalness: 0.05 }),
    );

    // Build preview meshes (shared & reused across hover frames)
    this.previewFillMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.24,
        depthWrite: false,
      }),
    );
    this.previewWireMat = this.track(
      new THREE.LineBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.95,
      }),
    );
    this.previewBoxMesh = new THREE.Mesh(this.unitBoxGeo, this.previewFillMat);
    this.previewBoxMesh.name = 'preview-footprint';
    this.previewWireMesh = new THREE.LineSegments(this.unitBoxEdgesGeo, this.previewWireMat);
    this.previewWireMesh.name = 'preview-wireframe';

    this.previewBridgeFillMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    this.previewBridgeWireMat = this.track(
      new THREE.LineBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.95,
      }),
    );
    this.previewBridgeMesh = new THREE.Mesh(this.unitBoxGeo, this.previewBridgeFillMat);
    this.previewBridgeMesh.name = 'preview-bridge-span';
    this.previewBridgeMesh.visible = false;
    this.previewBridgeWire = new THREE.LineSegments(
      this.unitBoxEdgesGeo,
      this.previewBridgeWireMat,
    );
    this.previewBridgeWire.name = 'preview-bridge-wireframe';
    this.previewBridgeWire.visible = false;

    this.previewGroup.add(
      this.previewBoxMesh,
      this.previewWireMesh,
      this.previewBridgeMesh,
      this.previewBridgeWire,
    );
  }

  private track<T extends { dispose(): void }>(res: T): T {
    this.sharedDisposables.push(res);
    return res;
  }

  sync(
    view: MatchView,
    time: number,
    viewerTeam: number | null,
    hoveredBuildingId: string | null = null,
  ): void {
    if (this.disposed) return;

    const forts = view.forts;
    if (forts === null) {
      if (
        this.slotVisuals.size > 0 ||
        this.accentVisuals.size > 0 ||
        this.badgeVisuals.size > 0 ||
        this.transientEffects.length > 0 ||
        this.turretAimTargets.size > 0 ||
        this.previewGroup.visible
      ) {
        this.clear();
      }
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    const focusTeam = viewerTeam ?? view.activeTeamIndex;

    const visibleBuildingById = new Map<string, FortBuildingState>();
    for (const b of forts.buildings) {
      if (!b.alive) continue;
      if (
        viewerTeam === null ||
        b.teamIndex === viewerTeam ||
        (b.kind === 'wonder' && !b.isolated) ||
        view.fog.isPointVisible(viewerTeam, b.pos)
      ) {
        visibleBuildingById.set(b.id, b);
      }
    }

    // 1. Sync tactical slot pads
    const activeSlotIds = new Set<string>();
    for (const slot of forts.slots) {
      activeSlotIds.add(slot.id);

      const slotVisible = viewerTeam === null || view.fog.isPointVisible(viewerTeam, slot);
      const visibleBuilding =
        slot.buildingId !== null ? (visibleBuildingById.get(slot.buildingId) ?? null) : null;
      const visible =
        viewerTeam === null ||
        slot.ownerTeamIndex === viewerTeam ||
        slot.connectedTeams.includes(viewerTeam) ||
        slotVisible;

      let pad = this.slotVisuals.get(slot.id);
      if (!visible) {
        if (pad) pad.group.visible = false;
        continue;
      }

      if (!pad) {
        pad = this.createSlotPadVisual(slot.id);
        this.slotVisuals.set(slot.id, pad);
        this.padGroup.add(pad.group);
      }

      pad.group.position.set(slot.x, slot.y + 0.08, slot.z);

      const hideNeutralHazardState =
        viewerTeam !== null &&
        slot.ownerTeamIndex === null &&
        !slotVisible &&
        visibleBuilding === null;
      const effectiveDestroyed = hideNeutralHazardState ? false : slot.destroyed;
      const effectiveRuinCooldown = hideNeutralHazardState ? 0 : slot.ruinCooldown;
      const effectiveOccupied =
        slot.buildingId !== null && (viewerTeam === null || slotVisible || visibleBuilding !== null);

      if (effectiveDestroyed) {
        pad.group.visible = true;
        pad.group.userData.padState = 'destroyed';
        pad.ring.visible = false;
        pad.innerRing.visible = false;
        pad.destroyedCross.visible = true;
      } else if (effectiveOccupied) {
        pad.group.visible = false;
        pad.group.userData.padState = 'occupied';
        pad.ring.visible = false;
        pad.innerRing.visible = false;
        pad.destroyedCross.visible = false;
      } else if (effectiveRuinCooldown > 0) {
        pad.group.visible = true;
        pad.group.userData.padState = 'ruin';
        pad.ring.visible = true;
        pad.innerRing.visible = true;
        pad.destroyedCross.visible = false;
        const pulse = 0.6 + Math.sin(time * 2.4 + pad.phase) * 0.14;
        pad.ringMat.color.set('#f59e0b');
        pad.ringMat.opacity = pulse;
        pad.innerMat.color.set('#d97706');
        pad.innerMat.opacity = pulse * 0.65;
        pad.ring.scale.setScalar(1.0);
      } else if (slot.connectedTeams.includes(focusTeam)) {
        pad.group.visible = true;
        pad.group.userData.padState = 'connected';
        pad.ring.visible = true;
        pad.innerRing.visible = true;
        pad.destroyedCross.visible = false;
        const teamColor = this.resolveTeamColor(view, focusTeam);
        const wave = Math.sin(time * 4.2 + pad.phase);
        pad.ringMat.color.set(teamColor);
        pad.ringMat.opacity = 0.74 + wave * 0.2;
        pad.innerMat.color.set(teamColor);
        pad.innerMat.opacity = 0.45 + wave * 0.15;
        pad.ring.scale.setScalar(1.0 + wave * 0.045);
      } else if (viewerTeam === null && slot.connectedTeams.length > 0) {
        pad.group.visible = true;
        pad.group.userData.padState = 'connected_other';
        pad.ring.visible = true;
        pad.innerRing.visible = false;
        pad.destroyedCross.visible = false;
        const otherColor = this.resolveTeamColor(view, slot.connectedTeams[0]);
        pad.ringMat.color.set(otherColor);
        pad.ringMat.opacity = 0.44 + Math.sin(time * 3.0 + pad.phase) * 0.08;
        pad.ring.scale.setScalar(1.0);
      } else {
        pad.group.visible = true;
        pad.group.userData.padState = 'unconnected';
        pad.ring.visible = true;
        pad.innerRing.visible = false;
        pad.destroyedCross.visible = false;
        pad.ringMat.color.set('#64748b');
        pad.ringMat.opacity = 0.34;
        pad.ring.scale.setScalar(1.0);
      }
    }

    for (const [slotId, pad] of this.slotVisuals) {
      if (!activeSlotIds.has(slotId)) {
        this.disposeSlotPadVisual(pad);
        this.slotVisuals.delete(slotId);
      }
    }

    // 2. Sync 3D building accents & cached world badges
    const aliveBuildingIds = new Set<string>();
    for (const b of forts.buildings) {
      if (!b.alive) continue;
      aliveBuildingIds.add(b.id);

      const hiddenByFog =
        viewerTeam !== null &&
        b.teamIndex !== viewerTeam &&
        !(b.kind === 'wonder' && !b.isolated) &&
        !view.fog.isPointVisible(viewerTeam, b.pos);

      const teamColor = this.resolveTeamColor(view, b.teamIndex);

      // 2a. 3D building accent
      if (this.hasAccentKind(b.kind)) {
        let accent = this.accentVisuals.get(b.id);
        if (hiddenByFog) {
          if (accent) accent.group.visible = false;
        } else {
          if (!accent || accent.kind !== b.kind) {
            if (accent) {
              this.disposeAccentVisual(accent);
            }
            accent = this.createAccentVisual(b, teamColor);
            this.accentVisuals.set(b.id, accent);
            this.accentGroup.add(accent.group);
          }
          accent.group.visible = true;
          this.updateAccentVisual(accent, b, time);
        }
      }

      // 2b. Cached world badge
      const shouldShowBadge =
        !hiddenByFog &&
        (b.kind === 'keep' ||
          b.kind === 'wonder' ||
          b.hp < b.maxHp ||
          b.isolated ||
          b.id === hoveredBuildingId);

      let badge = this.badgeVisuals.get(b.id);
      if (!shouldShowBadge) {
        if (badge) badge.sprite.visible = false;
        continue;
      }

      if (!badge) {
        badge = this.createBadgeVisual(b.id);
        this.badgeVisuals.set(b.id, badge);
        this.badgeGroup.add(badge.sprite);
      }

      badge.sprite.visible = true;
      const badgeYOffset = b.kind === 'keep' ? 4.8 : b.kind === 'wonder' ? 4.6 : 3.2;
      badge.sprite.position.set(b.pos.x, b.bounds.maxY + badgeYOffset, b.pos.z);

      const wonderTurns =
        b.kind === 'wonder' ? (forts.wonderTurnsLeftByTeam[b.teamIndex] ?? null) : null;
      const wonderKeySuffix = wonderTurns !== null ? `|${wonderTurns}` : '';
      const stateKey = `${b.kind}|${b.level}|${b.hp}/${b.maxHp}|${Math.round(b.foundationRatio * 100)}|${b.isolated ? 1 : 0}|${teamColor}${wonderKeySuffix}`;

      if (badge.lastStateKey !== stateKey) {
        badge.lastStateKey = stateKey;
        badge.sprite.userData.stateKey = stateKey;
        this.redrawBadgeCanvas(badge, b, teamColor, wonderTurns);
      }
    }

    // Immediately dispose accents & badges of collapsed/removed buildings
    for (const [id, accent] of this.accentVisuals) {
      if (!aliveBuildingIds.has(id)) {
        this.disposeAccentVisual(accent);
        this.accentVisuals.delete(id);
      }
    }
    for (const [id, badge] of this.badgeVisuals) {
      if (!aliveBuildingIds.has(id)) {
        this.disposeBadgeVisual(badge);
        this.badgeVisuals.delete(id);
      }
    }
  }

  setBuildPreview(
    visible: boolean,
    slot: FortSlotState | null,
    kind: ConstructibleFortKind | null,
    valid: boolean,
    bridgeTargetSlot: FortSlotState | null = null,
  ): void {
    if (this.disposed || !visible || !slot || !kind) {
      this.previewGroup.visible = false;
      this.previewBridgeMesh.visible = false;
      this.previewBridgeWire.visible = false;
      return;
    }

    const def = FORT_BUILDING_DEFS[kind];
    const sizeXZ = def.footprintHalfXZ * 2 + 1;
    const height = def.heightByLevel[1];
    const colorHex = valid ? '#22c55e' : '#ef4444';

    this.previewGroup.visible = true;
    this.previewFillMat.color.set(colorHex);
    this.previewWireMat.color.set(colorHex);

    this.previewBoxMesh.position.set(slot.x, slot.y + height * 0.5, slot.z);
    this.previewBoxMesh.scale.set(sizeXZ, height, sizeXZ);
    this.previewWireMesh.position.copy(this.previewBoxMesh.position);
    this.previewWireMesh.scale.copy(this.previewBoxMesh.scale);

    if (kind === 'bridge' && bridgeTargetSlot) {
      const fullDx = bridgeTargetSlot.x - slot.x;
      const fullDz = bridgeTargetSlot.z - slot.z;
      const fullDist = Math.max(1, Math.hypot(fullDx, fullDz));
      const dirX = fullDx / fullDist;
      const dirZ = fullDz / fullDist;
      // Match stampBridge() targetStopTrim (stop 4v before target center when fullDist > 6)
      const targetStopTrim = fullDist > 6 ? 4 : 0;
      const spanDist = Math.max(2, fullDist - targetStopTrim);
      const midX = slot.x + dirX * spanDist * 0.5;
      const midZ = slot.z + dirZ * spanDist * 0.5;
      const midY = (slot.y + bridgeTargetSlot.y) * 0.5 + 0.5;
      const yaw = Math.atan2(dirX, dirZ);

      this.previewBridgeFillMat.color.set(colorHex);
      this.previewBridgeWireMat.color.set(colorHex);
      this.previewBridgeMesh.position.set(midX, midY, midZ);
      this.previewBridgeMesh.rotation.set(0, yaw, 0);
      this.previewBridgeMesh.scale.set(5, 1.8, spanDist);
      this.previewBridgeMesh.visible = true;

      this.previewBridgeWire.position.copy(this.previewBridgeMesh.position);
      this.previewBridgeWire.rotation.copy(this.previewBridgeMesh.rotation);
      this.previewBridgeWire.scale.copy(this.previewBridgeMesh.scale);
      this.previewBridgeWire.visible = true;
    } else {
      this.previewBridgeMesh.visible = false;
      this.previewBridgeWire.visible = false;
    }
  }

  handleEvents(events: readonly SimEvent[]): void {
    if (this.disposed || events.length === 0) return;

    for (const ev of events) {
      switch (ev.type) {
        case 'FORT_BUILDING_BUILT':
          this.spawnConstructionVfx(ev.pos, '#fbbf24');
          break;
        case 'FORT_BUILDING_REPAIRED':
          this.spawnConstructionVfx(ev.pos, '#34d399');
          break;
        case 'FORT_BUILDING_COLLAPSED':
          if (ev.kind !== 'keep') {
            this.spawnCollapseVfx(ev.pos, false);
          }
          break;
        case 'FORT_KEEP_DESTROYED':
          this.spawnCollapseVfx(ev.pos, true);
          break;
        case 'FORT_TURRET_FIRE':
          this.turretAimTargets.set(ev.buildingId, {
            targetPos: { ...ev.targetPos },
            timer: TURRET_AIM_HOLD_SECONDS,
          });
          this.aimTurretAccent(ev.buildingId, ev.targetPos);
          this.spawnTurretFireVfx(ev.from, ev.targetPos);
          break;
        case 'FORT_WONDER_TICK':
          this.spawnWonderTickVfx(ev.pos);
          break;
        default:
          break;
      }
    }
  }

  update(dt: number): void {
    if (this.disposed || dt <= 0) return;

    for (const [buildingId, entry] of this.turretAimTargets) {
      entry.timer -= dt;
      if (entry.timer <= 0) {
        this.turretAimTargets.delete(buildingId);
      }
    }

    for (let i = this.transientEffects.length - 1; i >= 0; i--) {
      const fx = this.transientEffects[i];
      fx.age += dt;
      if (fx.age >= fx.lifetime) {
        this.transientEffects.splice(i, 1);
        this.removeTransient(fx);
        continue;
      }
      const progress = Math.min(1, fx.age / fx.lifetime);
      fx.step(dt, progress);
    }
  }

  clear(): void {
    for (const pad of this.slotVisuals.values()) {
      this.disposeSlotPadVisual(pad);
    }
    this.slotVisuals.clear();

    for (const accent of this.accentVisuals.values()) {
      this.disposeAccentVisual(accent);
    }
    this.accentVisuals.clear();

    for (const badge of this.badgeVisuals.values()) {
      this.disposeBadgeVisual(badge);
    }
    this.badgeVisuals.clear();

    for (const fx of this.transientEffects) {
      this.removeTransient(fx);
    }
    this.transientEffects.length = 0;

    this.turretAimTargets.clear();
    this.previewGroup.visible = false;
    this.previewBridgeMesh.visible = false;
    this.previewBridgeWire.visible = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;

    for (const res of this.sharedDisposables) {
      res.dispose();
    }
    this.sharedDisposables.length = 0;
  }

  private resolveTeamColor(view: MatchView, teamIndex: number): string {
    return (
      view.teams[teamIndex]?.color ??
      TEAM_COLORS[((teamIndex % TEAM_COLORS.length) + TEAM_COLORS.length) % TEAM_COLORS.length] ??
      '#38bdf8'
    );
  }

  private hasAccentKind(kind: FortBuildingKind): boolean {
    return kind === 'keep' || kind === 'turret' || kind === 'wonder' || kind === 'watchtower';
  }

  private createSlotPadVisual(slotId: string): SlotPadVisual {
    const group = new THREE.Group();
    group.name = `fort-pad-${slotId}`;
    group.userData = { slotId, padState: 'unconnected' };

    const ringMat = new THREE.MeshBasicMaterial({
      color: '#64748b',
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: '#64748b',
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const ring = new THREE.Mesh(this.padRingGeo, ringMat);
    ring.name = 'pad-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.rotation.z = Math.PI / 8; // flat-top octagon

    const innerRing = new THREE.Mesh(this.padInnerRingGeo, innerMat);
    innerRing.name = 'pad-inner-ring';
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.rotation.z = Math.PI / 8;

    const destroyedCross = new THREE.Group();
    destroyedCross.name = 'pad-destroyed-x';
    destroyedCross.visible = false;
    const barA = new THREE.Mesh(this.padCrossBarGeo, this.matPadCross);
    barA.rotation.y = Math.PI / 4;
    const barB = new THREE.Mesh(this.padCrossBarGeo, this.matPadCross);
    barB.rotation.y = -Math.PI / 4;
    destroyedCross.add(barA, barB);

    group.add(ring, innerRing, destroyedCross);
    return {
      group,
      ring,
      innerRing,
      destroyedCross,
      ringMat,
      innerMat,
      phase: hashPhase(slotId),
    };
  }

  private disposeSlotPadVisual(pad: SlotPadVisual): void {
    this.padGroup.remove(pad.group);
    pad.ringMat.dispose();
    pad.innerMat.dispose();
  }

  private createAccentVisual(b: FortBuildingState, teamColor: string): BuildingAccentVisual {
    const group = new THREE.Group();
    group.name = `fort-accent-${b.kind}-${b.id}`;
    group.userData = { buildingId: b.id, kind: b.kind };
    const disposables: Array<{ dispose(): void }> = [];
    const visual: BuildingAccentVisual = {
      kind: b.kind,
      group,
      disposables,
      phase: hashPhase(b.id),
    };

    if (b.kind === 'keep') {
      const pole = new THREE.Mesh(this.flagpoleGeo, this.matIron);
      pole.position.y = 2.2;
      const finial = new THREE.Mesh(this.flagFinialGeo, this.matGoldFinial);
      finial.position.y = 4.5;

      const pennantPivot = new THREE.Group();
      pennantPivot.name = 'keep-pennant-pivot';
      pennantPivot.position.set(0, 3.65, 0);

      const pennantMat = new THREE.MeshStandardMaterial({
        color: teamColor,
        roughness: 0.55,
        metalness: 0.08,
      });
      disposables.push(pennantMat);
      const pennant = new THREE.Mesh(this.pennantGeo, pennantMat);
      pennant.name = 'keep-pennant';
      pennant.position.set(1.08, 0, 0);
      pennantPivot.add(pennant);

      group.add(pole, finial, pennantPivot);
      visual.pennantPivot = pennantPivot;
      visual.pennantMesh = pennant;
    } else if (b.kind === 'turret') {
      const base = new THREE.Mesh(this.turretBaseGeo, this.matDarkSteel);
      base.position.y = 0.35;

      const barrelPivot = new THREE.Group();
      barrelPivot.name = 'turret-barrel-pivot';
      barrelPivot.position.y = 0.95;

      const head = new THREE.Mesh(this.turretHeadGeo, this.matSteel);
      barrelPivot.add(head);

      const bandMat = new THREE.MeshStandardMaterial({
        color: teamColor,
        roughness: 0.45,
        metalness: 0.2,
      });
      disposables.push(bandMat);
      const band = new THREE.Mesh(this.unitBoxGeo, bandMat);
      band.scale.set(1.42, 0.22, 1.52);
      band.position.y = 0.16;
      barrelPivot.add(band);

      const barrelPitchPivot = new THREE.Group();
      barrelPitchPivot.name = 'turret-barrel-pitch';
      barrelPitchPivot.position.set(0, 0.08, 0.45);

      const barrel = new THREE.Mesh(this.turretBarrelGeo, this.matDarkSteel);
      barrel.name = 'turret-barrel';
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0, 1.15);

      const muzzle = new THREE.Mesh(this.turretMuzzleGeo, this.matSteel);
      muzzle.position.set(0, 0, 2.38);

      barrelPitchPivot.add(barrel, muzzle);
      barrelPivot.add(barrelPitchPivot);
      group.add(base, barrelPivot);

      visual.barrelPivot = barrelPivot;
      visual.barrelPitchPivot = barrelPitchPivot;
    } else if (b.kind === 'wonder') {
      const haloMat = new THREE.MeshBasicMaterial({
        color: '#fbbf24',
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        color: '#fef08a',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      disposables.push(haloMat, coreMat);

      const halo = new THREE.Mesh(this.wonderHaloGeo, haloMat);
      halo.name = 'wonder-halo';
      halo.rotation.x = Math.PI * 0.35;

      const core = new THREE.Mesh(this.wonderCoreGeo, coreMat);
      core.name = 'wonder-core';

      group.add(halo, core);
      visual.wonderHalo = halo;
      visual.wonderCore = core;
      visual.wonderHaloMat = haloMat;
      visual.wonderCoreMat = coreMat;
    } else if (b.kind === 'watchtower') {
      const mast = new THREE.Mesh(this.watchMastGeo, this.matIron);
      mast.position.y = 0.7;

      const beaconMat = new THREE.MeshBasicMaterial({
        color: '#fde047',
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      disposables.push(beaconMat);

      const beacon = new THREE.Mesh(this.watchBeaconGeo, beaconMat);
      beacon.name = 'watchtower-beacon';
      beacon.position.y = 1.55;

      group.add(mast, beacon);
      visual.watchBeacon = beacon;
      visual.watchBeaconMat = beaconMat;
    }

    return visual;
  }

  private updateAccentVisual(
    accent: BuildingAccentVisual,
    b: FortBuildingState,
    time: number,
  ): void {
    if (b.kind === 'keep') {
      accent.group.position.set(b.pos.x, b.bounds.maxY + 1, b.pos.z);
      if (accent.pennantPivot) {
        accent.pennantPivot.rotation.y = Math.sin(time * 3.2 + accent.phase) * 0.28;
      }
      if (accent.pennantMesh) {
        accent.pennantMesh.rotation.z = Math.sin(time * 4.6 + accent.phase) * 0.08;
      }
    } else if (b.kind === 'turret') {
      accent.group.position.set(b.pos.x, b.bounds.maxY + 0.8, b.pos.z);
      const aimEntry = this.turretAimTargets.get(b.id);
      if (aimEntry && accent.barrelPivot) {
        this.applyTurretAim(accent, b.pos, b.bounds.maxY + 0.8, aimEntry.targetPos);
      } else if (accent.barrelPivot) {
        if (!b.isolated) {
          accent.barrelPivot.rotation.y = Math.sin(time * 0.9 + accent.phase) * 0.85;
        }
        if (accent.barrelPitchPivot) {
          accent.barrelPitchPivot.rotation.x = -0.15;
        }
      }
    } else if (b.kind === 'wonder') {
      accent.group.position.set(b.pos.x, b.bounds.maxY + 1.5, b.pos.z);
      if (accent.wonderHalo && accent.wonderCore && accent.wonderHaloMat && accent.wonderCoreMat) {
        if (b.isolated) {
          accent.wonderHaloMat.color.set('#64748b');
          accent.wonderHaloMat.opacity = 0.32;
          accent.wonderCoreMat.color.set('#94a3b8');
          accent.wonderCoreMat.opacity = 0.24;
          accent.wonderCore.position.y = 0;
        } else {
          accent.wonderHalo.rotation.y = time * 1.4 + accent.phase;
          accent.wonderHalo.rotation.x = Math.PI * 0.35 + Math.sin(time * 1.8) * 0.14;
          accent.wonderCore.rotation.y = -time * 1.9;
          accent.wonderCore.position.y = Math.sin(time * 2.6 + accent.phase) * 0.32;
          accent.wonderHaloMat.color.set('#fbbf24');
          accent.wonderHaloMat.opacity = 0.88 + Math.sin(time * 3.5) * 0.08;
          accent.wonderCoreMat.color.set('#fef08a');
          accent.wonderCoreMat.opacity = 0.85;
        }
      }
    } else if (b.kind === 'watchtower') {
      accent.group.position.set(b.pos.x, b.bounds.maxY + 0.9, b.pos.z);
      if (accent.watchBeacon && accent.watchBeaconMat) {
        if (b.isolated) {
          accent.watchBeaconMat.color.set('#475569');
          accent.watchBeaconMat.opacity = 0.32;
          accent.watchBeacon.scale.setScalar(0.85);
        } else {
          const pulse = 0.95 + Math.sin(time * 4.5 + accent.phase) * 0.14;
          accent.watchBeaconMat.color.set('#fde047');
          accent.watchBeaconMat.opacity = 0.85 + Math.sin(time * 4.5 + accent.phase) * 0.12;
          accent.watchBeacon.scale.setScalar(pulse);
          accent.watchBeacon.rotation.y = time * 1.8;
        }
      }
    }
  }

  private aimTurretAccent(buildingId: string, targetPos: Vec3): void {
    const accent = this.accentVisuals.get(buildingId);
    if (!accent || accent.kind !== 'turret' || !accent.barrelPivot) return;
    this.applyTurretAim(accent, accent.group.position, accent.group.position.y, targetPos);
  }

  private applyTurretAim(
    accent: BuildingAccentVisual,
    origin: Vec3,
    mountY: number,
    targetPos: Vec3,
  ): void {
    if (!accent.barrelPivot) return;
    const dx = targetPos.x - origin.x;
    const dz = targetPos.z - origin.z;
    const dy = targetPos.y - (mountY + 1.0);
    const horiz = Math.max(0.001, Math.hypot(dx, dz));
    accent.barrelPivot.rotation.y = Math.atan2(dx, dz);
    if (accent.barrelPitchPivot) {
      const pitch = Math.max(-0.35, Math.min(0.65, Math.atan2(dy, horiz)));
      accent.barrelPitchPivot.rotation.x = -pitch;
    }
  }

  private disposeAccentVisual(accent: BuildingAccentVisual): void {
    this.accentGroup.remove(accent.group);
    for (const res of accent.disposables) {
      res.dispose();
    }
    accent.disposables.length = 0;
  }

  private createBadgeVisual(buildingId: string): BuildingBadgeVisual {
    const created = createBadgeCanvas(BADGE_WIDTH, BADGE_HEIGHT);
    const canvas = created?.canvas ?? null;
    const ctx = created?.ctx ?? null;

    let texture: THREE.CanvasTexture | null = null;
    if (canvas) {
      texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;
    }

    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.name = `fort-badge-${buildingId}`;
    sprite.scale.set(BADGE_WORLD_WIDTH, BADGE_WORLD_HEIGHT, 1);
    sprite.userData = { buildingId, stateKey: '' };

    return {
      sprite,
      material,
      canvas,
      ctx,
      texture,
      lastStateKey: '',
    };
  }

  private redrawBadgeCanvas(
    badge: BuildingBadgeVisual,
    b: FortBuildingState,
    teamColor: string,
    wonderTurnsLeft: number | null,
  ): void {
    const ctx = badge.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, BADGE_WIDTH, BADGE_HEIGHT);

    // Dark translucent tactical badge pill
    drawRoundedRectPath(ctx, 4, 4, BADGE_WIDTH - 8, BADGE_HEIGHT - 8, 14);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = b.isolated ? '#f59e0b' : teamColor;
    ctx.stroke();

    // Header: icon + short building title + Lv.2 / Wonder turns / Isolated tag
    const def = FORT_BUILDING_DEFS[b.kind];
    let title = `${def.icon} ${b.kind === 'keep' ? 'KEEP' : b.kind.toUpperCase()}`;
    if (b.level > 1) title += ` Lv.${b.level}`;
    if (b.kind === 'wonder' && wonderTurnsLeft !== null) {
      title += ` ${wonderTurnsLeft}T`;
    }

    ctx.font = '900 21px "Trebuchet MS", "Arial Black", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = b.kind === 'wonder' ? '#fde047' : '#f8fafc';
    ctx.fillText(title, 14, 26, b.isolated ? BADGE_WIDTH - 102 : BADGE_WIDTH - 28);

    if (b.isolated) {
      ctx.font = '900 15px "Trebuchet MS", system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('CUT OFF', BADGE_WIDTH - 14, 26);
    }

    // HP bar
    const hpRatio = b.maxHp > 0 ? Math.max(0, Math.min(1, b.hp / b.maxHp)) : 0;
    const barX = 14;
    const barY = 46;
    const barW = 160;
    const barH = 18;

    drawRoundedRectPath(ctx, barX, barY, barW, barH, 6);
    ctx.fillStyle = '#1e293b';
    ctx.fill();

    if (hpRatio > 0) {
      drawRoundedRectPath(ctx, barX, barY, Math.max(8, barW * hpRatio), barH, 6);
      ctx.fillStyle = hpRatio < 0.3 ? '#ef4444' : hpRatio < 0.6 ? '#f59e0b' : teamColor;
      ctx.fill();
    }

    ctx.font = '900 18px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(`${Math.max(0, Math.round(b.hp))}/${b.maxHp}`, barX + barW + 8, barY + barH * 0.5);

    // Foundation integrity strip
    const foundPct = Math.max(0, Math.min(1, b.foundationRatio));
    const fY = 72;
    const fH = 8;
    ctx.fillStyle = '#334155';
    ctx.fillRect(barX, fY, BADGE_WIDTH - 28, fH);
    ctx.fillStyle = foundPct < 0.4 ? '#f97316' : '#94a3b8';
    ctx.fillRect(barX, fY, (BADGE_WIDTH - 28) * foundPct, fH);

    if (badge.texture) {
      badge.texture.needsUpdate = true;
    }
  }

  private disposeBadgeVisual(badge: BuildingBadgeVisual): void {
    this.badgeGroup.remove(badge.sprite);
    if (badge.texture) {
      badge.texture.dispose();
      badge.texture = null;
    }
    badge.material.map = null;
    badge.material.dispose();
  }

  private addTransient(fx: TransientEffect): void {
    if (this.transientEffects.length >= MAX_TRANSIENT_EFFECTS) {
      const oldest = this.transientEffects.shift();
      if (oldest) this.removeTransient(oldest);
    }
    this.vfxGroup.add(fx.object);
    this.transientEffects.push(fx);
  }

  private removeTransient(fx: TransientEffect): void {
    this.vfxGroup.remove(fx.object);
    fx.disposeResources?.();
  }

  private spawnConstructionVfx(pos: Vec3, ringHex: string): void {
    // Expanding golden/emerald shimmer ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: ringHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'fort-build-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.3, pos.z);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.7,
      step: (dt, p) => {
        ring.position.y += 2.2 * dt;
        ring.scale.setScalar(1.4 + p * 4.4);
        ringMat.opacity = Math.max(0, 0.9 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    // Dust puffs around base
    const puffGroup = new THREE.Group();
    puffGroup.name = 'fort-build-dust';
    const dustMat = new THREE.MeshBasicMaterial({
      color: '#e2e8f0',
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    const puffs: Array<{ mesh: THREE.Mesh; vx: number; vz: number }> = [];
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const mesh = new THREE.Mesh(this.unitSphereGeo, dustMat);
      mesh.position.set(
        pos.x + Math.cos(angle) * 1.6,
        pos.y + 0.5,
        pos.z + Math.sin(angle) * 1.6,
      );
      mesh.scale.setScalar(0.55);
      puffGroup.add(mesh);
      puffs.push({ mesh, vx: Math.cos(angle) * 2.4, vz: Math.sin(angle) * 2.4 });
    }

    this.addTransient({
      object: puffGroup,
      age: 0,
      lifetime: 0.65,
      step: (dt, p) => {
        for (const puff of puffs) {
          puff.mesh.position.x += puff.vx * (1 - p * 0.5) * dt;
          puff.mesh.position.y += 1.6 * dt;
          puff.mesh.position.z += puff.vz * (1 - p * 0.5) * dt;
          puff.mesh.scale.setScalar(0.55 + p * 0.9);
        }
        dustMat.opacity = Math.max(0, 0.68 * (1 - p));
      },
      disposeResources: () => dustMat.dispose(),
    });
  }

  private spawnCollapseVfx(pos: Vec3, isKeep: boolean): void {
    const scale = isKeep ? 1.65 : 1.0;
    const lifetime = isKeep ? 1.5 : 1.15;

    // Expanding ground shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: isKeep ? '#fb923c' : '#d6d3d1',
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = isKeep ? 'fort-keep-collapse-ring' : 'fort-collapse-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.25, pos.z);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: lifetime * 0.8,
      step: (_dt, p) => {
        ring.scale.setScalar((1.8 + p * 7.5) * scale);
        ringMat.opacity = Math.max(0, 0.88 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    // Multi-wave ballistic stone rubble burst
    const rubbleGroup = new THREE.Group();
    rubbleGroup.name = isKeep ? 'fort-keep-rubble' : 'fort-collapse-rubble';
    const chunkCount = isKeep ? 14 : 8;
    const chunks: Array<{ mesh: THREE.Mesh; vx: number; vy: number; vz: number; spin: number }> = [];
    for (let i = 0; i < chunkCount; i++) {
      const angle = (i / chunkCount) * Math.PI * 2 + (i % 3) * 0.2;
      const speed = (4.0 + (i % 4) * 1.8) * scale;
      const mat = i % 2 === 0 ? this.matRubbleRock : this.matRubbleDark;
      const mesh = new THREE.Mesh(this.unitBoxGeo, mat);
      const sz = (0.45 + (i % 3) * 0.2) * (isKeep ? 1.25 : 1.0);
      mesh.scale.set(sz, sz * 0.85, sz);
      mesh.position.set(
        pos.x + Math.cos(angle) * 1.1 * scale,
        pos.y + 1.2 + (i % 3) * 0.8,
        pos.z + Math.sin(angle) * 1.1 * scale,
      );
      rubbleGroup.add(mesh);
      chunks.push({
        mesh,
        vx: Math.cos(angle) * speed,
        vy: (6.5 + (i % 5) * 1.9) * (isKeep ? 1.2 : 1.0),
        vz: Math.sin(angle) * speed,
        spin: (i % 2 === 0 ? 1 : -1) * (4 + (i % 4)),
      });
    }

    this.addTransient({
      object: rubbleGroup,
      age: 0,
      lifetime,
      step: (dt, p) => {
        for (const c of chunks) {
          c.vy -= GRAVITY * 0.8 * dt;
          c.mesh.position.x += c.vx * dt;
          c.mesh.position.y += c.vy * dt;
          c.mesh.position.z += c.vz * dt;
          c.mesh.rotation.x += c.spin * dt;
          c.mesh.rotation.z += c.spin * 0.7 * dt;
          if (p > 0.75) {
            const shrink = Math.max(0.05, 1 - (p - 0.75) / 0.25);
            c.mesh.scale.multiplyScalar(Math.pow(shrink, dt * 6));
          }
        }
      },
    });

    // Rising dust plume
    const plumeGroup = new THREE.Group();
    plumeGroup.name = isKeep ? 'fort-keep-plume' : 'fort-collapse-plume';
    const plumeMat = new THREE.MeshBasicMaterial({
      color: isKeep ? '#a8a29e' : '#cbd5e1',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const lobes: Array<{ mesh: THREE.Mesh; vx: number; vy: number; vz: number; baseScale: number }> = [];
    const lobeCount = isKeep ? 6 : 4;
    for (let i = 0; i < lobeCount; i++) {
      const a = (i / lobeCount) * Math.PI * 2;
      const mesh = new THREE.Mesh(this.unitSphereGeo, plumeMat);
      const baseScale = (1.1 + (i % 2) * 0.5) * scale;
      mesh.position.set(
        pos.x + Math.cos(a) * 1.2 * scale,
        pos.y + 1.0 + i * 0.35,
        pos.z + Math.sin(a) * 1.2 * scale,
      );
      mesh.scale.setScalar(baseScale);
      plumeGroup.add(mesh);
      lobes.push({
        mesh,
        vx: Math.cos(a) * 1.4 * scale,
        vy: (2.8 + (i % 3) * 0.9) * scale,
        vz: Math.sin(a) * 1.4 * scale,
        baseScale,
      });
    }

    this.addTransient({
      object: plumeGroup,
      age: 0,
      lifetime,
      step: (dt, p) => {
        for (const l of lobes) {
          l.mesh.position.x += l.vx * (1 - p * 0.5) * dt;
          l.mesh.position.y += l.vy * dt;
          l.mesh.position.z += l.vz * (1 - p * 0.5) * dt;
          l.mesh.scale.setScalar(l.baseScale * (1 + p * 1.5));
        }
        plumeMat.opacity = Math.max(0, 0.72 * (1 - p));
      },
      disposeResources: () => plumeMat.dispose(),
    });
  }

  private spawnTurretFireVfx(from: Vec3, targetPos: Vec3): void {
    // 0.35s glowing targeting lock beam from turret to target
    const dx = targetPos.x - from.x;
    const dy = targetPos.y - from.y;
    const dz = targetPos.z - from.z;
    const len = Math.max(0.1, Math.hypot(dx, dy, dz));

    const beamMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(this.unitCylinderGeo, beamMat);
    beam.name = 'fort-turret-lock-beam';
    beam.position.set(
      (from.x + targetPos.x) * 0.5,
      (from.y + targetPos.y) * 0.5,
      (from.z + targetPos.z) * 0.5,
    );
    beam.scale.set(0.12, len, 0.12);
    this.tmpDir.set(dx / len, dy / len, dz / len);
    this.tmpQuat.setFromUnitVectors(UP_AXIS, this.tmpDir);
    beam.quaternion.copy(this.tmpQuat);

    this.addTransient({
      object: beam,
      age: 0,
      lifetime: 0.35,
      step: (_dt, p) => {
        const radius = 0.12 * (1 - p * 0.5);
        beam.scale.set(radius, len, radius);
        beamMat.opacity = Math.max(0, 0.85 * (1 - p));
      },
      disposeResources: () => beamMat.dispose(),
    });

    // Brief bright muzzle flash sphere
    const flashMat = new THREE.MeshBasicMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const flash = new THREE.Mesh(this.unitSphereGeo, flashMat);
    flash.name = 'fort-turret-muzzle-flash';
    flash.position.set(from.x, from.y, from.z);
    flash.scale.setScalar(0.8);

    this.addTransient({
      object: flash,
      age: 0,
      lifetime: 0.22,
      step: (_dt, p) => {
        flash.scale.setScalar(0.8 + p * 1.4);
        flashMat.opacity = Math.max(0, 0.95 * (1 - p));
      },
      disposeResources: () => flashMat.dispose(),
    });
  }

  private spawnWonderTickVfx(pos: Vec3): void {
    const haloMat = new THREE.MeshBasicMaterial({
      color: '#fbbf24',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, haloMat);
    ring.name = 'fort-wonder-tick-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.8, pos.z);
    ring.scale.setScalar(2.0);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 1.0,
      step: (dt, p) => {
        ring.position.y += 4.5 * dt;
        ring.scale.setScalar(2.0 + p * 6.5);
        haloMat.opacity = Math.max(0, 0.92 * (1 - p));
      },
      disposeResources: () => haloMat.dispose(),
    });
  }
}
