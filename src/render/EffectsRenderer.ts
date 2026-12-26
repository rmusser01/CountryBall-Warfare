import * as THREE from 'three';
import {
  UNIT_COLLISION_RADIUS,
  GRID_X,
  GRID_Z,
  INITIAL_WATER_LEVEL,
  type CrateState,
  type CritterKind,
  type CritterState,
  type DisasterKind,
  type DisasterState,
  type MatchView,
  type MineState,
  type ProjectileState,
  type SimEvent,
  type UnitState,
  type Vec3,
} from '../sim/game/Types';
import { gunHit, GUN_MUZZLE_Y } from '../sim/game/GunLock';
import { GUNS, isGun, WEAPONS } from '../sim/game/Weapons';
import { GAS_CLOUD_TURN_ENDS, GAS_CLOUD_VERTICAL_SCALE } from '../sim/game/HazardSystem';
import { GRAVITY } from '../sim/physics/PhysicsStepper';
import { findRopeHold, ROPE_MAX_PIVOTS } from '../sim/physics/RopePhysics';
import { raycastVoxels } from '../sim/physics/VoxelRaycast';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';
import { GHOST_SECONDS } from './GraveField';
import { HazardParticles } from './HazardParticles';

const AIRSTRIKE_BOMB_COUNT = 5;
const AIRSTRIKE_SPACING = 3.8;

const AIM_DOT_COUNT = 6;
const AIM_PREVIEW_DURATION = 0.7;

const MAX_RUBBLE_PER_BLAST = 18;
const MAX_TRANSIENT_EFFECTS = 220;
const SPLASH_DROPLET_COUNT = 10;
/** Seconds from a ball leaving the map to each firework burst. With FIREWORK_SECONDS, ends within DEATH_ANIM_SECONDS. */
export const FIREWORK_DELAYS: readonly number[] = [0, 0.35, 0.7];
const FIREWORK_SECONDS = 1.2;
const FIREWORK_SPARKS = 140;
const MAX_POOLED_GAS_CLOUDS = 12;
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

interface ProjectileVisual {
  group: THREE.Group;
  weaponId: ProjectileState['weaponId'];
  isBomblet: boolean;
  isMeteor?: boolean;
  meteorCore?: THREE.Mesh;
  thruster?: THREE.Mesh;
  spark?: THREE.Mesh;
  halo?: THREE.Mesh;
  led?: THREE.Mesh;
}

interface DisasterVisual {
  group: THREE.Group;
  kind: DisasterKind;
  disposables: Array<{ dispose(): void }>;
  lockGroup?: THREE.Group;
  lockOuter?: THREE.Mesh;
  lockInner?: THREE.Mesh;
  beamGroup?: THREE.Group;
  beamCore?: THREE.Mesh;
  beamOuter?: THREE.Mesh;
  beamBurnRing?: THREE.Mesh;
  beaconGroup?: THREE.Group;
  beaconRing?: THREE.Mesh;
  warheadGroup?: THREE.Group;
  bombTrail?: THREE.Mesh;
  bombGlint?: THREE.Mesh;
  bombGlintMat?: THREE.MeshBasicMaterial;
  bombDangerRing?: THREE.Mesh;
}

/** Opacity multiplier for a gas cloud: 1 at full turns left, thinning 0.2 per turn end down to 0.4. */
export function gasCloudOpacityScale(turnEndsLeft: number): number {
  if (!Number.isFinite(turnEndsLeft)) return 1;
  const t = Math.max(1, Math.min(GAS_CLOUD_TURN_ENDS, turnEndsLeft));
  return 1 - (GAS_CLOUD_TURN_ENDS - t) * 0.2;
}

interface GasCloudPoolEntry {
  group: THREE.Group;
  shellMat: THREE.MeshBasicMaterial;
  shell: THREE.Mesh;
}

interface MineVisual {
  group: THREE.Group;
  ledMat: THREE.MeshBasicMaterial;
}

interface CrateVisual {
  group: THREE.Group;
  kind: CrateState['kind'];
  chuteGroup: THREE.Group;
}

/** Blocks the Pogo Stick's spring reaches below the ball, and the length of the whole pole. */
const POGO_SPRING = 0.9;
const POGO_POLE = 3.1;

interface TransientEffect {
  object: THREE.Object3D;
  age: number;
  lifetime: number;
  isPopup?: boolean;
  step: (dt: number, progress: number) => void;
  disposeResources?: () => void;
}

function getAimDirection(yaw: number, pitch: number): Vec3 {
  const cosP = Math.cos(pitch);
  return {
    x: Math.sin(yaw) * cosP,
    y: Math.sin(pitch),
    z: Math.cos(yaw) * cosP,
  };
}

/** Blocks between the ball and where its rope starts in first person. */
const FPS_ROPE_GAP = 1.5;

/** Where the rope's ring shows: the hold under the aim of the local player now choosing a rope, else null. */
export function ropeRingHold(engine: MatchView): { point: Vec3; normal: Vec3 } | null {
  const active = engine.getActiveUnit();
  return active?.alive &&
    engine.phase === 'ACTING' &&
    engine.isLocalPlayerControllingTurn() &&
    engine.selectedWeapon === 'rope' &&
    engine.ropeLatchesLeft > 0
    ? findRopeHold(engine.grid, active)
    : null;
}

/**
 * Renders world gameplay entities (projectiles, mines, parachuting crates),
 * 3D aim arrow + gravity launch-tangent dots, surface-projected Airstrike preview,
 * and transient combat VFX (explosions, smoke, capped rubble, splashes, traces,
 * comic bat swings, and floating damage popups with strict GPU disposal).
 */
export class EffectsRenderer {
  readonly group: THREE.Group;

  private readonly projectileGroup: THREE.Group;
  private readonly mineGroup: THREE.Group;
  private readonly crateGroup: THREE.Group;
  private readonly hazardGroup: THREE.Group;
  private readonly critterGroup: THREE.Group;
  private readonly disasterGroup: THREE.Group;
  private readonly aimGroup: THREE.Group;
  private readonly aimArrowGroup: THREE.Group;
  private readonly aimDotsGroup: THREE.Group;
  private readonly aimDots: THREE.Mesh[] = [];
  private readonly sightGroup: THREE.Group;
  private readonly sightBeam: THREE.Mesh;
  private readonly sightDot: THREE.Mesh;
  /** Below 1 in a scope, so the laser does not grow over the target. */
  private sightScale = 1;
  private readonly matSight: THREE.MeshBasicMaterial;
  private readonly airstrikePreviewGroup: THREE.Group;
  private readonly airstrikeRing: THREE.Mesh;
  private readonly airstrikeRingMat: THREE.MeshBasicMaterial;
  private readonly airstrikeDropDotMat: THREE.MeshBasicMaterial;
  private readonly airstrikeDropDiscMat: THREE.MeshBasicMaterial;
  private readonly airstrikeMarkersGroup: THREE.Group;
  private readonly airstrikeMarkers: THREE.Group[] = [];
  private readonly homingBeaconGroup: THREE.Group;
  private readonly homingBeaconRing: THREE.Mesh;
  private readonly teleportPreviewGroup: THREE.Group;
  private readonly teleportRingMat: THREE.MeshBasicMaterial;
  private readonly teleportBeamMat: THREE.MeshBasicMaterial;
  private readonly teleportBeam: THREE.Mesh;
  private readonly vfxGroup: THREE.Group;
  private elapsedTime = 0;
  // dt from the last update() (0 when paused or just cleared); hazard particles emit on it.
  private fireSpawnDt = 0;
  readonly particles = new HazardParticles();
  // undefined until the first sync, so that sync counts as a viewer change
  private lastViewer: number | null | undefined = undefined;

  private readonly projectileVisuals = new Map<string, ProjectileVisual>();
  private readonly mineVisuals = new Map<string, MineVisual>();
  private readonly crateVisuals = new Map<string, CrateVisual>();
  private readonly critterMeshes = new Map<string, THREE.Group>();
  private readonly disasterVisuals = new Map<string, DisasterVisual>();
  private readonly gasCloudPool: GasCloudPoolEntry[] = [];
  private readonly transientEffects: TransientEffect[] = [];
  private boardCenterX = GRID_X * 0.5;
  private boardCenterZ = GRID_Z * 0.5;

  private readonly sharedDisposables: Array<{ dispose(): void }> = [];

  // Shared geometries
  private readonly unitSphereGeo: THREE.SphereGeometry;
  private readonly unitBoxGeo: THREE.BoxGeometry;
  private readonly shockwaveRingGeo: THREE.RingGeometry;
  private readonly batArcGeo: THREE.TorusGeometry;
  private readonly confettiGeo: THREE.PlaneGeometry;

  // Projectile shared geometries & materials
  private readonly bazBodyGeo: THREE.CylinderGeometry;
  private readonly bazNoseGeo: THREE.ConeGeometry;
  private readonly bazFinGeo: THREE.BoxGeometry;
  private readonly bazThrusterGeo: THREE.ConeGeometry;
  private readonly grenadeBodyGeo: THREE.IcosahedronGeometry;
  private readonly grenadeNeckGeo: THREE.CylinderGeometry;
  private readonly grenadeRingGeo: THREE.TorusGeometry;
  private readonly clusterStripeGeo: THREE.TorusGeometry;
  private readonly bombBodyGeo: THREE.CylinderGeometry;
  private readonly bombNoseGeo: THREE.SphereGeometry;
  private readonly bombFinGeo: THREE.BoxGeometry;
  private readonly dynamiteStickGeo: THREE.CylinderGeometry;
  private readonly dynamiteBandGeo: THREE.CylinderGeometry;
  private readonly dynamiteFuseGeo: THREE.CylinderGeometry;
  private readonly sparkGeo: THREE.OctahedronGeometry;
  private readonly mortarBodyGeo: THREE.CylinderGeometry;
  private readonly mortarCollarGeo: THREE.TorusGeometry;
  private readonly homingBodyGeo: THREE.CylinderGeometry;
  private readonly bananaArcGeo: THREE.TorusGeometry;
  private readonly bananaTipGeo: THREE.ConeGeometry;
  private readonly holyOrbGeo: THREE.SphereGeometry;
  private readonly holyCrossVGeo: THREE.BoxGeometry;
  private readonly holyCrossHGeo: THREE.BoxGeometry;
  private readonly holyHaloGeo: THREE.TorusGeometry;
  private readonly polandHalfGeo: THREE.CylinderGeometry;
  private readonly beamCylinderGeo: THREE.CylinderGeometry;
  private readonly molotovBodyGeo: THREE.CylinderGeometry;
  private readonly molotovNeckGeo: THREE.CylinderGeometry;
  private readonly canisterBodyGeo: THREE.CylinderGeometry;
  private readonly canisterBandGeo: THREE.CylinderGeometry;

  private readonly matOlive: THREE.MeshStandardMaterial;
  private readonly matRed: THREE.MeshStandardMaterial;
  private readonly matDarkMetal: THREE.MeshStandardMaterial;
  private readonly matThruster: THREE.MeshBasicMaterial;
  private readonly matGrenadeGreen: THREE.MeshStandardMaterial;
  private readonly matYellowPin: THREE.MeshStandardMaterial;
  private readonly matClusterOrange: THREE.MeshStandardMaterial;
  private readonly matBombletYellow: THREE.MeshStandardMaterial;
  private readonly matBombGrey: THREE.MeshStandardMaterial;
  private readonly matDynamiteRed: THREE.MeshStandardMaterial;
  private readonly matFuseRope: THREE.MeshStandardMaterial;
  private readonly matSparkWhite: THREE.MeshBasicMaterial;
  private readonly matSparkYellow: THREE.MeshBasicMaterial;
  private readonly matBrass: THREE.MeshStandardMaterial;
  private readonly matCyanTip: THREE.MeshStandardMaterial;
  private readonly matCyanGlow: THREE.MeshBasicMaterial;
  private readonly matBananaYellow: THREE.MeshStandardMaterial;
  private readonly matBananaStem: THREE.MeshStandardMaterial;
  private readonly matHolyGold: THREE.MeshStandardMaterial;
  private readonly matHolyHalo: THREE.MeshBasicMaterial;
  private readonly matPolandWhite: THREE.MeshStandardMaterial;
  private readonly matAmberGlass: THREE.MeshStandardMaterial;
  private readonly matNapalmOrange: THREE.MeshStandardMaterial;
  private readonly matToxicBand: THREE.MeshBasicMaterial;
  private readonly matStickyClay: THREE.MeshStandardMaterial;
  private readonly matStickyLedHot: THREE.MeshBasicMaterial;
  private readonly matStickyLedDim: THREE.MeshBasicMaterial;

  // Mine shared geometries & materials
  private readonly mineBodyGeo: THREE.CylinderGeometry;
  private readonly mineRimGeo: THREE.TorusGeometry;
  private readonly mineLedGeo: THREE.SphereGeometry;
  private readonly matMineBody: THREE.MeshStandardMaterial;
  private readonly matMineRim: THREE.MeshStandardMaterial;

  // Crate shared geometries & materials
  private readonly crateBoxGeo: THREE.BoxGeometry;
  private readonly crateTrimGeo: THREE.BoxGeometry;
  private readonly cratePanelGeo: THREE.BoxGeometry;
  private readonly crateCrossHGeo: THREE.BoxGeometry;
  private readonly crateCrossVGeo: THREE.BoxGeometry;
  private readonly crateBandGeo: THREE.BoxGeometry;
  private readonly crateStarGeo: THREE.OctahedronGeometry;
  private readonly chuteCanopyGeo: THREE.SphereGeometry;
  private readonly chuteStringGeo: THREE.CylinderGeometry;

  private readonly matWood: THREE.MeshStandardMaterial;
  private readonly matWoodDark: THREE.MeshStandardMaterial;
  private readonly matCream: THREE.MeshStandardMaterial;
  private readonly matHealthCross: THREE.MeshStandardMaterial;
  private readonly matWeaponGold: THREE.MeshStandardMaterial;
  private readonly matChuteWhite: THREE.MeshStandardMaterial;
  private readonly matChuteString: THREE.MeshBasicMaterial;

  // Shared particle materials
  private readonly matRubbleDark: THREE.MeshStandardMaterial;
  private readonly matRubbleBrown: THREE.MeshStandardMaterial;
  private readonly matDroplet: THREE.MeshBasicMaterial;

  // Critter shared geometries & materials
  private readonly critterWoolGeo: THREE.SphereGeometry;
  private readonly critterHeadGeo: THREE.SphereGeometry;
  private readonly critterHornGeo: THREE.TorusGeometry;
  private readonly critterLegGeo: THREE.CylinderGeometry;
  private readonly critterWingBladeGeo: THREE.BoxGeometry;
  private readonly critterFeatherGeo: THREE.BoxGeometry;
  private readonly critterCapeGeo: THREE.BoxGeometry;
  private readonly critterKerchiefGeo: THREE.ConeGeometry;
  private readonly critterCaneGeo: THREE.CylinderGeometry;
  private readonly critterEyeGeo: THREE.SphereGeometry;
  private readonly critterBeakGeo: THREE.ConeGeometry;
  private readonly critterRibbonGeo: THREE.BoxGeometry;

  private readonly matWoolWhite: THREE.MeshStandardMaterial;
  private readonly matCritterCharcoal: THREE.MeshStandardMaterial;
  private readonly matCritterGold: THREE.MeshStandardMaterial;
  private readonly matHussarCrimson: THREE.MeshStandardMaterial;
  private readonly matHussarFeather: THREE.MeshStandardMaterial;
  private readonly matBabushkaShawl: THREE.MeshStandardMaterial;
  private readonly matBabushkaFloral: THREE.MeshStandardMaterial;
  private readonly matBabushkaFace: THREE.MeshStandardMaterial;
  private readonly matBisonBrown: THREE.MeshStandardMaterial;
  private readonly matBisonMane: THREE.MeshStandardMaterial;
  private readonly matBisonHorn: THREE.MeshStandardMaterial;
  private readonly matFalconGold: THREE.MeshStandardMaterial;
  private readonly matFalconWing: THREE.MeshStandardMaterial;
  private readonly matCritterWhite: THREE.MeshBasicMaterial;
  private readonly matCritterBlack: THREE.MeshBasicMaterial;

  // Wave 3: Steel Bridge ghost preview & Glide Chute canopy
  private readonly bridgePreviewGroup: THREE.Group;
  private readonly bridgePreviewPool: THREE.Mesh[] = [];
  private readonly matBridgeValid: THREE.MeshBasicMaterial;
  private readonly matBridgeInvalid: THREE.MeshBasicMaterial;
  private readonly parachuteGroup: THREE.Group;
  private readonly glideCanopyGeo: THREE.SphereGeometry;
  private readonly glideBandGeo: THREE.TorusGeometry;
  private readonly glideLineGeo: THREE.CylinderGeometry;
  private readonly matGlideCanopy: THREE.MeshStandardMaterial;
  private readonly matGlideBand: THREE.MeshStandardMaterial;

  // Pogo Stick: its origin is the foot; the coils spread over the gap up to the ball
  private readonly pogoGroup: THREE.Group;
  private readonly pogoCoils: THREE.Mesh[] = [];

  // Rope: one stretched cylinder per segment, a knob at the anchor, and the aiming ring
  private readonly ropeGroup: THREE.Group;
  private readonly ropePieces: THREE.Mesh[] = [];
  private readonly ropeKnob: THREE.Mesh;
  private readonly ropeRing: THREE.Mesh;

  // Wave 4: Super Weapon placement preview, disaster meshes, meteor & mega-explosion VFX
  private readonly superStrikePreviewGroup: THREE.Group;
  private readonly superPreviewOuterRing: THREE.Mesh;
  private readonly superPreviewInnerRing: THREE.Mesh;
  private readonly superPreviewBeacon: THREE.Mesh;
  private readonly superPreviewBeam: THREE.Mesh;
  private readonly superPreviewOuterMat: THREE.MeshBasicMaterial;
  private readonly superPreviewInnerMat: THREE.MeshBasicMaterial;
  private readonly superPreviewBeaconMat: THREE.MeshBasicMaterial;
  private readonly superPreviewBeamMat: THREE.MeshBasicMaterial;

  private readonly meteorCoreGeo: THREE.IcosahedronGeometry;
  private readonly meteorMagmaGeo: THREE.IcosahedronGeometry;
  private readonly meteorTailGeo: THREE.ConeGeometry;
  private readonly matMeteorRock: THREE.MeshStandardMaterial;
  private readonly matMeteorMagma: THREE.MeshBasicMaterial;
  private readonly matMeteorTail: THREE.MeshBasicMaterial;

  private readonly obeliskPlinthGeo: THREE.BoxGeometry;
  private readonly obeliskColumnGeo: THREE.CylinderGeometry;
  private readonly obeliskCapGeo: THREE.ConeGeometry;
  private readonly matMarble: THREE.MeshStandardMaterial;
  private readonly matObeliskGold: THREE.MeshStandardMaterial;

  private readonly unitCylinderGeo: THREE.CylinderGeometry;
  private readonly unitOpenCylinderGeo: THREE.CylinderGeometry;
  private readonly laserLockOuterGeo: THREE.RingGeometry;
  private readonly laserLockInnerGeo: THREE.RingGeometry;
  private readonly matLaserCore: THREE.MeshBasicMaterial;
  private readonly matLaserOuter: THREE.MeshBasicMaterial;
  private readonly matLaserLock: THREE.MeshBasicMaterial;

  private readonly bomb500BodyGeo: THREE.CylinderGeometry;
  private readonly bomb500NoseGeo: THREE.ConeGeometry;
  private readonly bomb500FinGeo: THREE.BoxGeometry;
  private readonly bomb500TrailGeo: THREE.ConeGeometry;
  private readonly bomb500GlintGeo: THREE.SphereGeometry;
  private readonly matBombBeacon: THREE.MeshBasicMaterial;
  private readonly matBombRing: THREE.MeshBasicMaterial;

  private readonly mushroomCapTorusGeo: THREE.TorusGeometry;
  private readonly nukeDomeGeo: THREE.SphereGeometry;

  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private disposed = false;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'effects-root';

    this.projectileGroup = new THREE.Group();
    this.projectileGroup.name = 'projectiles';
    this.mineGroup = new THREE.Group();
    this.mineGroup.name = 'mines';
    this.crateGroup = new THREE.Group();
    this.crateGroup.name = 'crates';
    this.hazardGroup = new THREE.Group();
    this.hazardGroup.name = 'hazards';
    this.critterGroup = new THREE.Group();
    this.critterGroup.name = 'critters';
    this.disasterGroup = new THREE.Group();
    this.disasterGroup.name = 'disasters';
    this.vfxGroup = new THREE.Group();
    this.vfxGroup.name = 'transient-vfx';

    this.group.add(
      this.projectileGroup,
      this.mineGroup,
      this.crateGroup,
      this.hazardGroup,
      this.critterGroup,
      this.disasterGroup,
      this.vfxGroup,
    );

    // Shared VFX base geometries & materials
    this.unitSphereGeo = this.track(new THREE.SphereGeometry(1, 12, 10));
    this.unitBoxGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    this.shockwaveRingGeo = this.track(new THREE.RingGeometry(0.72, 1.0, 28));
    this.batArcGeo = this.track(new THREE.TorusGeometry(1.4, 0.16, 8, 18, Math.PI * 0.72));
    this.confettiGeo = this.track(new THREE.PlaneGeometry(1, 1));

    this.matRubbleDark = this.track(
      new THREE.MeshStandardMaterial({ color: '#3b3532', roughness: 0.92, metalness: 0.04 }),
    );
    this.matRubbleBrown = this.track(
      new THREE.MeshStandardMaterial({ color: '#5c4738', roughness: 0.9, metalness: 0.04 }),
    );
    this.matDroplet = this.track(new THREE.MeshBasicMaterial({ color: '#a8f0ff' }));

    // Critter shared geometries & materials (disposed cleanly in dispose())
    this.critterWoolGeo = this.track(new THREE.SphereGeometry(0.42, 10, 8));
    this.critterHeadGeo = this.track(new THREE.SphereGeometry(0.32, 10, 8));
    this.critterHornGeo = this.track(new THREE.TorusGeometry(0.18, 0.055, 6, 12, Math.PI * 1.15));
    this.critterLegGeo = this.track(new THREE.CylinderGeometry(0.08, 0.07, 0.48, 7));
    this.critterWingBladeGeo = this.track(new THREE.BoxGeometry(0.95, 0.06, 0.42));
    this.critterFeatherGeo = this.track(new THREE.BoxGeometry(0.45, 0.045, 0.14));
    this.critterCapeGeo = this.track(new THREE.BoxGeometry(0.74, 0.08, 0.78));
    this.critterKerchiefGeo = this.track(new THREE.ConeGeometry(0.46, 0.65, 10));
    this.critterCaneGeo = this.track(new THREE.CylinderGeometry(0.04, 0.035, 0.82, 6));
    this.critterEyeGeo = this.track(new THREE.SphereGeometry(0.065, 6, 6));
    this.critterBeakGeo = this.track(new THREE.ConeGeometry(0.13, 0.36, 7));
    this.critterRibbonGeo = this.track(new THREE.BoxGeometry(0.12, 0.04, 0.72));

    this.matWoolWhite = this.track(
      new THREE.MeshStandardMaterial({ color: '#f4f4f0', roughness: 0.88 }),
    );
    this.matCritterCharcoal = this.track(
      new THREE.MeshStandardMaterial({ color: '#24262b', roughness: 0.65 }),
    );
    this.matCritterGold = this.track(
      new THREE.MeshStandardMaterial({ color: '#f5b800', roughness: 0.3, metalness: 0.55 }),
    );
    this.matHussarCrimson = this.track(
      new THREE.MeshStandardMaterial({ color: '#c1121f', roughness: 0.48 }),
    );
    this.matHussarFeather = this.track(
      new THREE.MeshStandardMaterial({
        color: '#fffdf7',
        roughness: 0.5,
        emissive: '#3a2e08',
        emissiveIntensity: 0.18,
      }),
    );
    this.matBabushkaShawl = this.track(
      new THREE.MeshStandardMaterial({ color: '#d62828', roughness: 0.7 }),
    );
    this.matBabushkaFloral = this.track(
      new THREE.MeshStandardMaterial({ color: '#ffb703', roughness: 0.6 }),
    );
    this.matBabushkaFace = this.track(
      new THREE.MeshStandardMaterial({ color: '#f6d5b8', roughness: 0.7 }),
    );
    this.matBisonBrown = this.track(
      new THREE.MeshStandardMaterial({ color: '#4a2e1d', roughness: 0.9 }),
    );
    this.matBisonMane = this.track(
      new THREE.MeshStandardMaterial({ color: '#2b180e', roughness: 0.92 }),
    );
    this.matBisonHorn = this.track(
      new THREE.MeshStandardMaterial({ color: '#e6dec8', roughness: 0.55 }),
    );
    this.matFalconGold = this.track(
      new THREE.MeshStandardMaterial({ color: '#b57b2a', roughness: 0.48 }),
    );
    this.matFalconWing = this.track(
      new THREE.MeshStandardMaterial({ color: '#7a4b16', roughness: 0.52 }),
    );
    this.matCritterWhite = this.track(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    this.matCritterBlack = this.track(new THREE.MeshBasicMaterial({ color: '#111111' }));

    // Projectile geometries & materials
    this.bazBodyGeo = this.track(new THREE.CylinderGeometry(0.18, 0.2, 0.95, 10));
    this.bazNoseGeo = this.track(new THREE.ConeGeometry(0.2, 0.42, 10));
    this.bazFinGeo = this.track(new THREE.BoxGeometry(0.55, 0.24, 0.05));
    this.bazThrusterGeo = this.track(new THREE.ConeGeometry(0.18, 0.5, 8));

    this.grenadeBodyGeo = this.track(new THREE.IcosahedronGeometry(0.32, 1));
    this.grenadeNeckGeo = this.track(new THREE.CylinderGeometry(0.1, 0.12, 0.18, 8));
    this.grenadeRingGeo = this.track(new THREE.TorusGeometry(0.12, 0.032, 6, 12));
    this.clusterStripeGeo = this.track(new THREE.TorusGeometry(0.33, 0.045, 6, 16));

    this.bombBodyGeo = this.track(new THREE.CylinderGeometry(0.22, 0.28, 1.05, 10));
    this.bombNoseGeo = this.track(new THREE.SphereGeometry(0.28, 10, 8));
    this.bombFinGeo = this.track(new THREE.BoxGeometry(0.64, 0.34, 0.06));

    this.dynamiteStickGeo = this.track(new THREE.CylinderGeometry(0.11, 0.11, 0.82, 8));
    this.dynamiteBandGeo = this.track(new THREE.CylinderGeometry(0.25, 0.25, 0.14, 10));
    this.dynamiteFuseGeo = this.track(new THREE.CylinderGeometry(0.025, 0.025, 0.32, 6));
    this.sparkGeo = this.track(new THREE.OctahedronGeometry(0.14, 0));

    this.mortarBodyGeo = this.track(new THREE.CylinderGeometry(0.24, 0.28, 0.86, 10));
    this.mortarCollarGeo = this.track(new THREE.TorusGeometry(0.27, 0.045, 6, 14));
    this.homingBodyGeo = this.track(new THREE.CylinderGeometry(0.15, 0.17, 1.05, 10));
    this.bananaArcGeo = this.track(new THREE.TorusGeometry(0.42, 0.13, 8, 14, Math.PI * 0.85));
    this.bananaTipGeo = this.track(new THREE.ConeGeometry(0.09, 0.2, 6));
    this.holyOrbGeo = this.track(new THREE.SphereGeometry(0.36, 14, 12));
    this.holyCrossVGeo = this.track(new THREE.BoxGeometry(0.1, 0.44, 0.1));
    this.holyCrossHGeo = this.track(new THREE.BoxGeometry(0.3, 0.1, 0.1));
    this.holyHaloGeo = this.track(new THREE.TorusGeometry(0.72, 0.06, 8, 24));
    this.polandHalfGeo = this.track(new THREE.CylinderGeometry(0.2, 0.2, 0.48, 10));
    this.beamCylinderGeo = this.track(new THREE.CylinderGeometry(0.45, 0.65, 5.2, 16, 1, true));
    this.molotovBodyGeo = this.track(new THREE.CylinderGeometry(0.18, 0.2, 0.56, 10));
    this.molotovNeckGeo = this.track(new THREE.CylinderGeometry(0.07, 0.13, 0.28, 8));
    this.canisterBodyGeo = this.track(new THREE.CylinderGeometry(0.2, 0.2, 0.72, 10));
    this.canisterBandGeo = this.track(new THREE.CylinderGeometry(0.215, 0.215, 0.2, 10));

    this.matOlive = this.track(new THREE.MeshStandardMaterial({ color: '#556b2f', roughness: 0.55 }));
    this.matRed = this.track(new THREE.MeshStandardMaterial({ color: '#d62828', roughness: 0.45 }));
    this.matDarkMetal = this.track(
      new THREE.MeshStandardMaterial({ color: '#2b2d42', roughness: 0.4, metalness: 0.35 }),
    );
    this.matThruster = this.track(new THREE.MeshBasicMaterial({ color: '#ff9f1c' }));
    this.matGrenadeGreen = this.track(
      new THREE.MeshStandardMaterial({ color: '#2d5a27', roughness: 0.65 }),
    );
    this.matYellowPin = this.track(
      new THREE.MeshStandardMaterial({ color: '#ffd166', roughness: 0.35, metalness: 0.4 }),
    );
    this.matClusterOrange = this.track(
      new THREE.MeshStandardMaterial({ color: '#f77f00', roughness: 0.5 }),
    );
    this.matBombletYellow = this.track(
      new THREE.MeshStandardMaterial({ color: '#ffbe0b', roughness: 0.45 }),
    );
    this.matBombGrey = this.track(
      new THREE.MeshStandardMaterial({ color: '#3a3f47', roughness: 0.45, metalness: 0.35 }),
    );
    this.matDynamiteRed = this.track(
      new THREE.MeshStandardMaterial({ color: '#d90429', roughness: 0.5 }),
    );
    this.matFuseRope = this.track(
      new THREE.MeshStandardMaterial({ color: '#d8c3a5', roughness: 0.85 }),
    );
    this.matSparkWhite = this.track(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    this.matSparkYellow = this.track(new THREE.MeshBasicMaterial({ color: '#ffe066' }));
    this.matBrass = this.track(
      new THREE.MeshStandardMaterial({ color: '#d4a017', roughness: 0.35, metalness: 0.55 }),
    );
    this.matCyanTip = this.track(
      new THREE.MeshStandardMaterial({ color: '#06b6d4', roughness: 0.3, metalness: 0.25 }),
    );
    this.matCyanGlow = this.track(new THREE.MeshBasicMaterial({ color: '#38bdf8' }));
    this.matBananaYellow = this.track(
      new THREE.MeshStandardMaterial({ color: '#ffe135', roughness: 0.42 }),
    );
    this.matBananaStem = this.track(
      new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.8 }),
    );
    this.matHolyGold = this.track(
      new THREE.MeshStandardMaterial({
        color: '#f5c518',
        emissive: '#6e4e00',
        emissiveIntensity: 0.35,
        roughness: 0.24,
        metalness: 0.65,
      }),
    );
    this.matHolyHalo = this.track(
      new THREE.MeshBasicMaterial({
        color: '#fff3a1',
        transparent: true,
        opacity: 0.9,
      }),
    );
    this.matPolandWhite = this.track(
      new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.45 }),
    );
    this.matAmberGlass = this.track(
      new THREE.MeshStandardMaterial({
        color: '#b45309',
        emissive: '#3b1900',
        emissiveIntensity: 0.2,
        roughness: 0.22,
        metalness: 0.15,
      }),
    );
    this.matNapalmOrange = this.track(
      new THREE.MeshStandardMaterial({
        color: '#f97316',
        emissive: '#7c2d12',
        emissiveIntensity: 0.25,
        roughness: 0.42,
      }),
    );
    this.matToxicBand = this.track(new THREE.MeshBasicMaterial({ color: '#84cc16' }));
    this.matStickyClay = this.track(
      new THREE.MeshStandardMaterial({ color: '#b91c1c', roughness: 0.85 }),
    );
    this.matStickyLedHot = this.track(new THREE.MeshBasicMaterial({ color: '#ff2a55' }));
    this.matStickyLedDim = this.track(new THREE.MeshBasicMaterial({ color: '#6b1020' }));

    this.group.add(this.particles.group);

    // Pooled toxic mustard gas cloud puff groups (shared unitSphereGeo + translucent green mats)
    for (let i = 0; i < MAX_POOLED_GAS_CLOUDS; i++) {
      const shellMat = this.track(
        new THREE.MeshBasicMaterial({
          color: '#84cc16',
          transparent: true,
          opacity: 0.12,
          depthWrite: false,
          // BackSide: still veils the view from inside the cloud, outlines it from outside
          side: THREE.BackSide,
        }),
      );
      const cloudGroup = new THREE.Group();
      cloudGroup.name = `gas-cloud-${i}`;
      cloudGroup.visible = false;
      // Unit shell = exactly the damage ellipsoid once the group scale is applied
      const shell = new THREE.Mesh(this.unitSphereGeo, shellMat);
      shell.name = 'gas-cloud-shell';
      cloudGroup.add(shell);
      this.gasCloudPool.push({ group: cloudGroup, shellMat, shell });
      this.hazardGroup.add(cloudGroup);
    }

    // Mine geometries & materials
    this.mineBodyGeo = this.track(new THREE.CylinderGeometry(0.54, 0.62, 0.26, 14));
    this.mineRimGeo = this.track(new THREE.TorusGeometry(0.56, 0.055, 6, 16));
    this.mineLedGeo = this.track(new THREE.SphereGeometry(0.14, 10, 8));
    this.matMineBody = this.track(
      new THREE.MeshStandardMaterial({ color: '#2f343c', roughness: 0.55, metalness: 0.3 }),
    );
    this.matMineRim = this.track(
      new THREE.MeshStandardMaterial({ color: '#6c757d', roughness: 0.4, metalness: 0.45 }),
    );

    // Crate geometries & materials
    this.crateBoxGeo = this.track(new THREE.BoxGeometry(1.5, 1.5, 1.5));
    this.crateTrimGeo = this.track(new THREE.BoxGeometry(1.58, 0.16, 1.58));
    this.cratePanelGeo = this.track(new THREE.BoxGeometry(0.95, 0.95, 1.54));
    this.crateCrossHGeo = this.track(new THREE.BoxGeometry(0.68, 0.22, 1.58));
    this.crateCrossVGeo = this.track(new THREE.BoxGeometry(0.22, 0.68, 1.58));
    this.crateBandGeo = this.track(new THREE.BoxGeometry(1.56, 0.32, 1.56));
    this.crateStarGeo = this.track(new THREE.OctahedronGeometry(0.28, 0));
    this.chuteCanopyGeo = this.track(
      new THREE.SphereGeometry(1.45, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.54),
    );
    this.chuteStringGeo = this.track(new THREE.CylinderGeometry(0.025, 0.025, 2.25, 5));

    this.matWood = this.track(new THREE.MeshStandardMaterial({ color: '#c68b59', roughness: 0.78 }));
    this.matWoodDark = this.track(
      new THREE.MeshStandardMaterial({ color: '#6b4423', roughness: 0.85 }),
    );
    this.matCream = this.track(new THREE.MeshStandardMaterial({ color: '#f8f4e8', roughness: 0.65 }));
    this.matHealthCross = this.track(
      new THREE.MeshStandardMaterial({ color: '#e63946', roughness: 0.45 }),
    );
    this.matWeaponGold = this.track(
      new THREE.MeshStandardMaterial({ color: '#ffb703', roughness: 0.35, metalness: 0.3 }),
    );
    this.matChuteWhite = this.track(
      new THREE.MeshStandardMaterial({
        color: '#f7f9fc',
        roughness: 0.7,
        side: THREE.DoubleSide,
      }),
    );
    this.matChuteString = this.track(new THREE.MeshBasicMaterial({ color: '#dcdcdc' }));

    // 3D Aim Arrow & Launch-Tangent Dots
    this.aimGroup = new THREE.Group();
    this.aimGroup.name = 'aim-indicator';
    this.aimGroup.visible = false;

    this.aimArrowGroup = new THREE.Group();
    this.aimArrowGroup.name = 'aim-arrow';

    const shaftGeo = this.track(new THREE.CylinderGeometry(0.11, 0.11, 1.65, 10));
    const headGeo = this.track(new THREE.ConeGeometry(0.32, 0.72, 12));
    const outlineShaftGeo = this.track(new THREE.CylinderGeometry(0.145, 0.145, 1.68, 10));
    const outlineHeadGeo = this.track(new THREE.ConeGeometry(0.37, 0.78, 12));
    const matYellow = this.track(new THREE.MeshBasicMaterial({ color: '#ffd900' }));
    const matInkOutline = this.track(
      new THREE.MeshBasicMaterial({ color: '#1b1b1b', side: THREE.BackSide }),
    );

    const shaft = new THREE.Mesh(shaftGeo, matYellow);
    shaft.position.y = 0.82;
    const shaftOutline = new THREE.Mesh(outlineShaftGeo, matInkOutline);
    shaftOutline.position.y = 0.82;

    const head = new THREE.Mesh(headGeo, matYellow);
    head.position.y = 1.92;
    const headOutline = new THREE.Mesh(outlineHeadGeo, matInkOutline);
    headOutline.position.y = 1.92;

    this.aimArrowGroup.add(shaft, shaftOutline, head, headOutline);

    this.aimDotsGroup = new THREE.Group();
    this.aimDotsGroup.name = 'aim-dots';
    const dotGeo = this.track(new THREE.SphereGeometry(0.16, 8, 8));
    for (let i = 0; i < AIM_DOT_COUNT; i++) {
      const dotMat = this.track(
        new THREE.MeshBasicMaterial({
          color: '#ffffff',
          transparent: true,
          opacity: Math.max(0.35, 0.95 - i * 0.1),
        }),
      );
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.name = `aim-dot-${i}`;
      this.aimDots.push(dot);
      this.aimDotsGroup.add(dot);
    }

    // Laser sight of the 3D guns
    this.sightGroup = new THREE.Group();
    this.sightGroup.name = 'gun-sight';
    this.matSight = this.track(
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
    );
    this.sightBeam = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.045, 0.045, 1, 6, 1, true)),
      this.matSight,
    );
    this.sightDot = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.2, 10, 8)), this.matSight);
    this.sightGroup.add(this.sightBeam, this.sightDot);

    this.aimGroup.add(this.aimArrowGroup, this.aimDotsGroup, this.sightGroup);
    this.group.add(this.aimGroup);

    // Airstrike Surface Preview
    this.airstrikePreviewGroup = new THREE.Group();
    this.airstrikePreviewGroup.name = 'airstrike-preview';
    this.airstrikePreviewGroup.visible = false;

    const previewRingGeo = this.track(new THREE.RingGeometry(2.1, 2.65, 32));
    this.airstrikeRingMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#ff2e2e',
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.airstrikeRing = new THREE.Mesh(previewRingGeo, this.airstrikeRingMat);
    this.airstrikeRing.rotation.x = -Math.PI / 2;
    this.airstrikePreviewGroup.add(this.airstrikeRing);

    this.airstrikeMarkersGroup = new THREE.Group();
    this.airstrikeMarkersGroup.name = 'airstrike-markers';

    const dropDotGeo = this.track(new THREE.SphereGeometry(0.42, 10, 8));
    const dropDiscGeo = this.track(new THREE.RingGeometry(0.48, 0.82, 20));
    this.airstrikeDropDotMat = this.track(new THREE.MeshBasicMaterial({ color: '#ff4d4d' }));
    this.airstrikeDropDiscMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#ffb703',
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );

    for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
      const marker = new THREE.Group();
      marker.name = `airstrike-drop-${i}`;
      const orb = new THREE.Mesh(dropDotGeo, this.airstrikeDropDotMat);
      orb.position.y = 0.28;
      const disc = new THREE.Mesh(dropDiscGeo, this.airstrikeDropDiscMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.06;
      marker.add(orb, disc);
      this.airstrikeMarkers.push(marker);
      this.airstrikeMarkersGroup.add(marker);
    }

    this.airstrikePreviewGroup.add(this.airstrikeMarkersGroup);
    this.group.add(this.airstrikePreviewGroup);

    // Homing Missile Lock-On Beacon (pulsing green reticle + vertical pin)
    this.homingBeaconGroup = new THREE.Group();
    this.homingBeaconGroup.name = 'homing-beacon';
    this.homingBeaconGroup.visible = false;

    const beaconRingGeo = this.track(new THREE.RingGeometry(1.15, 1.55, 28));
    const beaconRingMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.homingBeaconRing = new THREE.Mesh(beaconRingGeo, beaconRingMat);
    this.homingBeaconRing.rotation.x = -Math.PI / 2;
    this.homingBeaconRing.position.y = 0.12;

    const beaconPinGeo = this.track(new THREE.CylinderGeometry(0.08, 0.08, 4.2, 8));
    const beaconPinMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#4ade80',
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      }),
    );
    const beaconPin = new THREE.Mesh(beaconPinGeo, beaconPinMat);
    beaconPin.position.y = 2.2;

    const beaconTipGeo = this.track(new THREE.OctahedronGeometry(0.38, 0));
    const beaconTipMat = this.track(new THREE.MeshBasicMaterial({ color: '#86efac' }));
    const beaconTip = new THREE.Mesh(beaconTipGeo, beaconTipMat);
    beaconTip.position.y = 4.4;

    this.homingBeaconGroup.add(this.homingBeaconRing, beaconPin, beaconTip);
    this.group.add(this.homingBeaconGroup);

    // Teleport Target Preview (glowing ring + upward beam toggling cyan valid / red invalid)
    this.teleportPreviewGroup = new THREE.Group();
    this.teleportPreviewGroup.name = 'teleport-preview';
    this.teleportPreviewGroup.visible = false;

    const tpRingGeo = this.track(new THREE.RingGeometry(1.0, 1.45, 28));
    this.teleportRingMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    const tpRing = new THREE.Mesh(tpRingGeo, this.teleportRingMat);
    tpRing.rotation.x = -Math.PI / 2;
    tpRing.position.y = 0.14;

    this.teleportBeamMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.teleportBeam = new THREE.Mesh(this.beamCylinderGeo, this.teleportBeamMat);
    this.teleportBeam.position.y = 2.75;

    this.teleportPreviewGroup.add(tpRing, this.teleportBeam);
    this.group.add(this.teleportPreviewGroup);

    // Wave 3: Steel Bridge voxel-accurate ghost preview (80 pooled cubes, zero per-frame allocations)
    this.bridgePreviewGroup = new THREE.Group();
    this.bridgePreviewGroup.name = 'bridge-preview';
    this.bridgePreviewGroup.visible = false;
    this.matBridgeValid = this.track(
      new THREE.MeshBasicMaterial({
        color: '#22c55e',
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    this.matBridgeInvalid = this.track(
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      }),
    );
    for (let i = 0; i < 80; i++) {
      const cube = new THREE.Mesh(this.unitBoxGeo, this.matBridgeValid);
      cube.scale.setScalar(1.02);
      cube.visible = false;
      this.bridgePreviewPool.push(cube);
      this.bridgePreviewGroup.add(cube);
    }
    this.group.add(this.bridgePreviewGroup);

    // Wave 3: Glide Chute striped canopy + 4 suspension lines
    this.parachuteGroup = new THREE.Group();
    this.parachuteGroup.name = 'glide-chute-canopy';
    this.parachuteGroup.visible = false;
    this.glideCanopyGeo = this.track(
      new THREE.SphereGeometry(1.75, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
    );
    this.glideBandGeo = this.track(new THREE.TorusGeometry(1.72, 0.08, 6, 20));
    this.glideBandGeo.rotateX(Math.PI * 0.5);
    this.glideLineGeo = this.track(new THREE.CylinderGeometry(0.025, 0.025, 2.25, 6));
    this.matGlideCanopy = this.track(
      new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        roughness: 0.65,
        side: THREE.DoubleSide,
      }),
    );
    this.matGlideBand = this.track(
      new THREE.MeshStandardMaterial({
        color: '#ef4444',
        roughness: 0.55,
      }),
    );
    const glideDome = new THREE.Mesh(this.glideCanopyGeo, this.matGlideCanopy);
    const glideBand = new THREE.Mesh(this.glideBandGeo, this.matGlideBand);
    glideBand.position.y = 0.05;
    this.parachuteGroup.add(glideDome, glideBand);
    const glideCorners: Array<[number, number]> = [
      [0.82, 0.82],
      [-0.82, 0.82],
      [0.82, -0.82],
      [-0.82, -0.82],
    ];
    for (const [cx, cz] of glideCorners) {
      const line = new THREE.Mesh(this.glideLineGeo, this.matChuteString);
      line.position.set(cx * 0.65, -1.05, cz * 0.65);
      line.rotation.z = -cx * 0.34;
      line.rotation.x = cz * 0.34;
      this.parachuteGroup.add(line);
    }
    this.group.add(this.parachuteGroup);

    const pogoMetal = this.track(new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.4 }));
    const pogoRed = this.track(new THREE.MeshStandardMaterial({ color: '#ef4444', roughness: 0.55 }));
    this.pogoGroup = new THREE.Group();
    this.pogoGroup.name = 'pogo-stick';
    this.pogoGroup.visible = false;
    const pogoPole = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.09, 0.09, POGO_POLE, 8)), pogoMetal);
    pogoPole.position.y = POGO_POLE / 2;
    const pogoBar = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.11, 0.11, 1.3, 8)), pogoRed);
    pogoBar.rotation.z = Math.PI / 2;
    pogoBar.position.y = POGO_POLE;
    const pogoFoot = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.2, 0.26, 0.16, 10)), pogoRed);
    pogoFoot.position.y = 0.08;
    this.pogoGroup.add(pogoPole, pogoBar, pogoFoot);
    const pogoCoilGeo = this.track(new THREE.TorusGeometry(0.24, 0.05, 6, 16));
    for (let i = 0; i < 5; i++) {
      const coil = new THREE.Mesh(pogoCoilGeo, pogoMetal);
      coil.rotation.x = Math.PI / 2;
      this.pogoCoils.push(coil);
      this.pogoGroup.add(coil);
    }
    this.group.add(this.pogoGroup);

    // Unlit warm yellow: shows against dirt, rock and sky, also in caves
    const ropeMat = this.track(new THREE.MeshBasicMaterial({ color: '#ffd23f' }));
    const ropePieceGeo = this.track(new THREE.CylinderGeometry(0.07, 0.07, 1, 6));
    this.ropeGroup = new THREE.Group();
    this.ropeGroup.name = 'rope';
    this.ropeGroup.visible = false;
    for (let i = 0; i < ROPE_MAX_PIVOTS; i++) {
      const piece = new THREE.Mesh(ropePieceGeo, ropeMat);
      piece.name = 'rope-piece';
      this.ropePieces.push(piece);
      this.ropeGroup.add(piece);
    }
    this.ropeKnob = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.18, 8, 6)), ropeMat);
    this.ropeKnob.name = 'rope-knob';
    this.ropeGroup.add(this.ropeKnob);
    this.ropeRing = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.45, 0.08, 6, 24)), ropeMat);
    this.ropeRing.name = 'rope-ring';
    this.ropeRing.visible = false;
    this.group.add(this.ropeGroup, this.ropeRing);

    // Wave 4: Shared meteor, disaster, and super-weapon VFX geometries & materials
    this.meteorCoreGeo = this.track(new THREE.IcosahedronGeometry(0.55, 0));
    this.meteorMagmaGeo = this.track(new THREE.IcosahedronGeometry(0.62, 0));
    this.meteorTailGeo = this.track(new THREE.ConeGeometry(0.46, 2.3, 8));
    this.matMeteorRock = this.track(
      new THREE.MeshStandardMaterial({ color: '#292524', roughness: 0.95 }),
    );
    this.matMeteorMagma = this.track(
      new THREE.MeshBasicMaterial({ color: '#ff5a1f', wireframe: true }),
    );
    this.matMeteorTail = this.track(
      new THREE.MeshBasicMaterial({
        color: '#fb923c',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    );

    this.obeliskPlinthGeo = this.track(new THREE.BoxGeometry(3.0, 0.75, 3.0));
    this.obeliskColumnGeo = this.track(new THREE.CylinderGeometry(1.05, 1.32, 9.2, 8));
    this.obeliskCapGeo = this.track(new THREE.ConeGeometry(1.42, 2.2, 4));
    this.matMarble = this.track(
      new THREE.MeshStandardMaterial({ color: '#f5f2eb', roughness: 0.42, metalness: 0.08 }),
    );
    this.matObeliskGold = this.track(
      new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.25, metalness: 0.65 }),
    );

    this.unitCylinderGeo = this.track(new THREE.CylinderGeometry(1, 1, 1, 16));
    this.unitOpenCylinderGeo = this.track(new THREE.CylinderGeometry(1, 1, 1, 16, 1, true));
    this.laserLockOuterGeo = this.track(new THREE.RingGeometry(3.2, 3.65, 36));
    this.laserLockInnerGeo = this.track(new THREE.RingGeometry(1.4, 1.75, 28));
    this.matLaserCore = this.track(
      new THREE.MeshBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      }),
    );
    this.matLaserOuter = this.track(
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.matLaserLock = this.track(
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );

    this.bomb500BodyGeo = this.track(new THREE.CylinderGeometry(0.5, 0.62, 2.4, 12));
    this.bomb500NoseGeo = this.track(new THREE.ConeGeometry(0.62, 1.1, 12));
    this.bomb500FinGeo = this.track(new THREE.BoxGeometry(1.65, 0.75, 0.12));
    this.bomb500TrailGeo = this.track(new THREE.ConeGeometry(0.55, 2.8, 8));
    this.bomb500GlintGeo = this.track(new THREE.SphereGeometry(0.32, 10, 8));
    this.matBombBeacon = this.track(
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.matBombRing = this.track(
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );

    this.mushroomCapTorusGeo = this.track(new THREE.TorusGeometry(1.0, 0.48, 10, 20));
    this.nukeDomeGeo = this.track(
      new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    );

    // Wave 4: Super Strike Placement Preview (surface-projected outer/inner rings + center beacon + laser beam)
    this.superStrikePreviewGroup = new THREE.Group();
    this.superStrikePreviewGroup.name = 'super-strike-preview';
    this.superStrikePreviewGroup.visible = false;

    const superRingGeo = this.track(new THREE.RingGeometry(0.92, 1.0, 48));
    const superBeaconGeo = this.track(new THREE.OctahedronGeometry(0.65, 0));
    const superBeamGeo = this.track(new THREE.CylinderGeometry(0.32, 0.32, 48, 12, 1, true));

    this.superPreviewOuterMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#facc15',
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.superPreviewInnerMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#facc15',
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.superPreviewBeaconMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#facc15',
        transparent: true,
        opacity: 0.92,
      }),
    );
    this.superPreviewBeamMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );

    this.superPreviewOuterRing = new THREE.Mesh(superRingGeo, this.superPreviewOuterMat);
    this.superPreviewOuterRing.name = 'super-preview-outer-ring';
    this.superPreviewOuterRing.rotation.x = -Math.PI / 2;

    this.superPreviewInnerRing = new THREE.Mesh(superRingGeo, this.superPreviewInnerMat);
    this.superPreviewInnerRing.name = 'super-preview-inner-ring';
    this.superPreviewInnerRing.rotation.x = -Math.PI / 2;
    this.superPreviewInnerRing.position.y = 0.04;

    this.superPreviewBeacon = new THREE.Mesh(superBeaconGeo, this.superPreviewBeaconMat);
    this.superPreviewBeacon.name = 'super-preview-beacon';
    this.superPreviewBeacon.position.y = 1.1;

    this.superPreviewBeam = new THREE.Mesh(superBeamGeo, this.superPreviewBeamMat);
    this.superPreviewBeam.name = 'super-preview-beam';
    this.superPreviewBeam.position.y = 24;
    this.superPreviewBeam.visible = false;

    this.superStrikePreviewGroup.add(
      this.superPreviewOuterRing,
      this.superPreviewInnerRing,
      this.superPreviewBeacon,
      this.superPreviewBeam,
    );
    this.group.add(this.superStrikePreviewGroup);
  }

  private track<T extends { dispose(): void }>(resource: T): T {
    this.sharedDisposables.push(resource);
    return resource;
  }

  syncEntities(
    engine: MatchView,
    time: number,
    fpsActive = false,
    viewerTeamIndex: number | null = null,
    sightScale = 1,
  ): void {
    if (this.disposed) return;
    this.sightScale = sightScale;
    this.boardCenterX = engine.grid.sizeX * 0.5;
    this.boardCenterZ = engine.grid.sizeZ * 0.5;
    this.syncProjectiles(engine, time, viewerTeamIndex);
    this.syncMines(engine, time, viewerTeamIndex);
    this.syncCrates(engine, time, viewerTeamIndex);
    this.syncHazards(engine, viewerTeamIndex);
    this.syncCritters(engine, time, viewerTeamIndex);
    this.syncDisasters(engine, time, viewerTeamIndex);
    this.syncParachute(engine, time, fpsActive, viewerTeamIndex);
    this.syncPogo(engine, fpsActive, viewerTeamIndex);
    this.syncRope(engine, fpsActive, viewerTeamIndex);
    this.syncAimIndicator(engine, time, fpsActive, viewerTeamIndex);
  }

  private syncParachute(
    engine: MatchView,
    time: number,
    hideActiveAim: boolean,
    viewerTeamIndex: number | null,
  ): void {
    const active = engine.getActiveUnit();
    const show =
      engine.activeTool?.kind === 'parachute' &&
      active !== null &&
      active.alive &&
      !hideActiveAim &&
      (viewerTeamIndex === null || engine.fog.isUnitVisibleToTeam(viewerTeamIndex, active));
    this.parachuteGroup.visible = show;
    if (!show || !active) return;

    this.parachuteGroup.position.set(active.pos.x, active.pos.y + 2.3, active.pos.z);
    this.parachuteGroup.rotation.z = Math.sin(time * 3.5) * 0.08;
  }

  /** The spring hangs under the ball and squashes against the ground, pushing the handle up. */
  private syncPogo(engine: MatchView, hidden: boolean, viewerTeamIndex: number | null): void {
    const active = engine.getActiveUnit();
    const show =
      engine.activeTool?.kind === 'pogo' &&
      active !== null &&
      active.alive &&
      !hidden &&
      (viewerTeamIndex === null || engine.fog.isUnitVisibleToTeam(viewerTeamIndex, active));
    this.pogoGroup.visible = show;
    if (!show || !active) return;

    const { x, y, z } = active.pos;
    const ground = engine.grid.floorBelow(x, y, z) + 1;
    const foot = Math.max(ground, y - UNIT_COLLISION_RADIUS - POGO_SPRING);
    const gap = y - UNIT_COLLISION_RADIUS - foot;
    this.pogoGroup.position.set(x, foot, z);
    this.pogoGroup.rotation.y = active.yaw;
    this.pogoCoils.forEach((coil, i) => {
      coil.position.y = 0.16 + ((i + 0.5) / this.pogoCoils.length) * gap;
    });
  }

  /** The rope for everyone who sees the ball; the ring only for the player aiming it. */
  private syncRope(engine: MatchView, fpsActive: boolean, viewerTeamIndex: number | null): void {
    const active = engine.getActiveUnit();
    const seen =
      active !== null &&
      active.alive &&
      (viewerTeamIndex === null || engine.fog.isUnitVisibleToTeam(viewerTeamIndex, active));

    const tool = engine.activeTool;
    this.ropeGroup.visible = seen && tool?.kind === 'rope';
    if (seen && tool?.kind === 'rope') {
      const { pivots } = tool;
      this.ropeKnob.position.set(pivots[0].x, pivots[0].y, pivots[0].z);
      for (let i = 0; i < this.ropePieces.length; i++) {
        const piece = this.ropePieces[i];
        piece.visible = false;
        if (i >= pivots.length) continue;
        const from = pivots[i];
        const last = i + 1 === pivots.length;
        const to = last ? active.pos : pivots[i + 1];
        this.tmpDir.set(to.x - from.x, to.y - from.y, to.z - from.z);
        const full = this.tmpDir.length();
        if (full < 1e-6) continue;
        this.tmpDir.divideScalar(full);
        // In first person the rope starts ahead of the eye and thinner, or it would fill the screen
        const length = last && fpsActive ? Math.max(full / 2, full - FPS_ROPE_GAP) : full;
        const thick = fpsActive ? 0.5 : 1;
        piece.visible = true;
        piece.position.set(from.x, from.y, from.z).addScaledVector(this.tmpDir, length / 2);
        piece.quaternion.setFromUnitVectors(UP_AXIS, this.tmpDir);
        piece.scale.set(thick, length, thick);
      }
    }

    const hold = seen ? ropeRingHold(engine) : null;
    this.ropeRing.visible = hold !== null;
    if (!hold) return;
    const { point, normal } = hold;
    // Side View sees a face edge-on: there the ring faces the viewer, its whole width off the face.
    // Elsewhere it lies on the face, a little off it so it doesn't flicker against it.
    const strip = engine.grid.strip;
    const off = strip ? 0.45 + 0.08 : 0.1;
    this.ropeRing.position.set(point.x + normal.x * off, point.y + normal.y * off, point.z + normal.z * off);
    this.ropeRing.quaternion.setFromUnitVectors(Z_AXIS, strip ? Z_AXIS : this.tmpDir.set(normal.x, normal.y, normal.z));
  }

  private syncHazards(
    engine: MatchView,
    viewerTeamIndex: number | null,
  ): void {
    const viewerChanged = viewerTeamIndex !== this.lastViewer;
    if (viewerChanged) {
      this.particles.clear();
      this.lastViewer = viewerTeamIndex;
    }
    const dt = this.fireSpawnDt;
    for (const ember of engine.fireEmbers) {
      if (viewerTeamIndex !== null && !engine.fog.isPointVisible(viewerTeamIndex, ember.pos)) continue;
      this.particles.emitEmber(ember, engine.grid, engine.waterLevel, dt);
    }

    const clouds = engine.gasClouds;
    for (let i = 0; i < this.gasCloudPool.length; i++) {
      const entry = this.gasCloudPool[i];
      if (i >= clouds.length) {
        entry.group.visible = false;
        continue;
      }
      const cloud = clouds[i];
      const visible =
        viewerTeamIndex === null || engine.fog.isPointVisible(viewerTeamIndex, cloud.pos);
      entry.group.visible = visible;
      if (!visible) continue;

      entry.group.position.set(cloud.pos.x, cloud.pos.y, cloud.pos.z);
      const r = cloud.radius;
      entry.group.scale.set(r, r * GAS_CLOUD_VERTICAL_SCALE, r);

      const fade = gasCloudOpacityScale(cloud.turnEndsLeft);
      entry.shellMat.opacity = 0.12 * fade;
      this.particles.emitGasCloud(
        cloud,
        fade,
        engine.wind,
        engine.grid,
        engine.waterLevel,
        dt,
        viewerChanged && dt > 0, // a pause emits nothing, prewarm included
      );
    }
  }

  private syncProjectiles(
    engine: MatchView,
    time: number,
    viewerTeamIndex: number | null,
  ): void {
    const projectiles = engine.projectiles;
    const activeIds = new Set<string>();

    for (const proj of projectiles) {
      activeIds.add(proj.id);
      let visual = this.projectileVisuals.get(proj.id);

      if (
        !visual ||
        visual.weaponId !== proj.weaponId ||
        visual.isBomblet !== Boolean(proj.isBomblet) ||
        Boolean(visual.isMeteor) !== Boolean(proj.isMeteor || proj.weaponId === 'meteor_barrage')
      ) {
        if (visual) {
          this.projectileGroup.remove(visual.group);
        }
        visual = this.buildProjectileVisual(proj);
        this.projectileVisuals.set(proj.id, visual);
        this.projectileGroup.add(visual.group);
      }

      const owner = engine.units.find((u) => u.id === proj.ownerId);
      const isFriendlyProj = viewerTeamIndex !== null && owner?.teamIndex === viewerTeamIndex;
      visual.group.visible =
        viewerTeamIndex === null ||
        isFriendlyProj ||
        engine.fog.isPointVisible(viewerTeamIndex, proj.pos);

      visual.group.position.set(proj.pos.x, proj.pos.y, proj.pos.z);

      if (proj.isMeteor || proj.weaponId === 'meteor_barrage') {
        const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
        if (speed > 1e-4) {
          this.tmpDir.set(proj.vel.x / speed, proj.vel.y / speed, proj.vel.z / speed);
          this.tmpQuat.setFromUnitVectors(UP_AXIS, this.tmpDir);
          visual.group.quaternion.copy(this.tmpQuat);
        }
        if (visual.meteorCore) {
          visual.meteorCore.rotation.set(proj.age * 6.5, proj.age * 4.8, proj.age * 5.2);
        }
        if (visual.thruster) {
          const pulse = 0.85 + Math.sin(time * 36) * 0.25;
          visual.thruster.scale.set(1, pulse, 1);
        }
      } else if (
        proj.weaponId === 'bazooka' ||
        proj.weaponId === 'homing' ||
        proj.weaponId === 'mortar' ||
        proj.weaponId === 'torpedo' ||
        proj.weaponId === 'poland_rocket'
      ) {
        const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
        if (speed > 1e-4) {
          this.tmpDir.set(proj.vel.x / speed, proj.vel.y / speed, proj.vel.z / speed);
          this.tmpQuat.setFromUnitVectors(UP_AXIS, this.tmpDir);
          visual.group.quaternion.copy(this.tmpQuat);
        }
        if (proj.weaponId === 'poland_rocket' && proj.polandPhase === 'dive') {
          visual.group.rotateY(time * 12);
        }
        if (visual.thruster) {
          const isSputter = proj.weaponId === 'poland_rocket' && proj.polandPhase === 'dive';
          const pulse = isSputter
            ? 0.35 + Math.abs(Math.sin(time * 28)) * 0.4
            : 0.85 + Math.sin(time * 42) * 0.28;
          visual.thruster.scale.set(1, pulse, 1);
        }
      } else if (proj.weaponId === 'airstrike' || proj.weaponId === 'napalm_strike') {
        const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
        if (speed > 1e-4) {
          this.tmpDir.set(proj.vel.x / speed, proj.vel.y / speed, proj.vel.z / speed);
        } else {
          this.tmpDir.copy(DOWN_AXIS);
        }
        // Bomb / napalm canister nose points along -Y in local space
        this.tmpQuat.setFromUnitVectors(DOWN_AXIS, this.tmpDir);
        visual.group.quaternion.copy(this.tmpQuat);
      } else if (proj.weaponId === 'dynamite') {
        visual.group.rotation.set(0, 0.4, 0);
        if (visual.spark) {
          const flicker = 0.65 + Math.abs(Math.sin(time * 36)) * 0.75;
          visual.spark.scale.setScalar(flicker);
          visual.spark.rotation.y = time * 14;
          visual.spark.material =
            Math.floor(time * 24) % 2 === 0 ? this.matSparkWhite : this.matSparkYellow;
        }
      } else if (proj.weaponId === 'molotov') {
        visual.group.rotation.set(proj.age * 5.6, proj.age * 3.8, proj.age * 2.9);
        if (visual.spark) {
          const flicker = 0.7 + Math.abs(Math.sin(time * 34)) * 0.65;
          visual.spark.scale.setScalar(flicker);
          visual.spark.rotation.y = time * 12;
          visual.spark.material =
            Math.floor(time * 22) % 2 === 0 ? this.matThruster : this.matSparkYellow;
        }
      } else if (proj.weaponId === 'sticky_clay') {
        if (proj.stuck) {
          visual.group.rotation.set(0, 0, 0);
        } else {
          visual.group.rotation.set(proj.age * 4.5, proj.age * 3.2, proj.age * 2.0);
        }
        if (visual.led) {
          const blinkFreq = proj.stuck ? 22 : 8;
          const hot = Math.sin(time * blinkFreq) > 0;
          visual.led.material = hot ? this.matStickyLedHot : this.matStickyLedDim;
          visual.led.scale.setScalar(hot ? 1.15 : 0.85);
        }
      } else if (proj.weaponId === 'holy_grenade') {
        const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
        if (speed > 0.8) {
          visual.group.rotation.set(proj.age * 4.0, proj.age * 3.0, proj.age * 1.8);
        } else {
          visual.group.rotation.set(0, time * 1.8, 0);
        }
        if (visual.halo) {
          const singing = Boolean(proj.holySinging);
          visual.halo.visible = singing;
          if (singing) {
            const haloPulse = 1.0 + Math.sin(time * 14) * 0.22;
            visual.halo.scale.setScalar(haloPulse);
            visual.halo.rotation.z = time * 4.5;
          }
        }
      } else if (proj.weaponId === 'banana') {
        visual.group.rotation.set(proj.age * 7.2, proj.age * 5.0, proj.age * 6.4);
      } else {
        // Grenade / cluster tumble
        visual.group.rotation.set(proj.age * 5.2, proj.age * 3.8, proj.age * 2.4);
      }
    }

    for (const [id, visual] of this.projectileVisuals) {
      if (!activeIds.has(id)) {
        this.projectileGroup.remove(visual.group);
        this.projectileVisuals.delete(id);
      }
    }
  }

  private buildProjectileVisual(proj: ProjectileState): ProjectileVisual {
    const group = new THREE.Group();
    group.name = `proj-${proj.id}`;
    const isBomblet = Boolean(proj.isBomblet);
    const isMeteor = Boolean(proj.isMeteor || proj.weaponId === 'meteor_barrage');
    const visual: ProjectileVisual = { group, weaponId: proj.weaponId, isBomblet, isMeteor };

    if (isMeteor) {
      const rockCore = new THREE.Mesh(this.meteorCoreGeo, this.matMeteorRock);
      rockCore.name = 'meteor-core';
      const magmaShell = new THREE.Mesh(this.meteorMagmaGeo, this.matMeteorMagma);
      magmaShell.name = 'meteor-magma';
      rockCore.add(magmaShell);

      // Fiery tail cone trailing behind velocity (local -Y when +Y is aligned with vel)
      const tail = new THREE.Mesh(this.meteorTailGeo, this.matMeteorTail);
      tail.name = 'meteor-tail';
      tail.position.y = -1.35;
      tail.rotation.x = Math.PI;
      visual.meteorCore = rockCore;
      visual.thruster = tail;

      group.add(rockCore, tail);
      return visual;
    }

    switch (proj.weaponId) {
      case 'bazooka': {
        const body = new THREE.Mesh(this.bazBodyGeo, this.matOlive);
        const nose = new THREE.Mesh(this.bazNoseGeo, this.matRed);
        nose.position.y = 0.66;

        const finA = new THREE.Mesh(this.bazFinGeo, this.matDarkMetal);
        finA.position.y = -0.34;
        const finB = new THREE.Mesh(this.bazFinGeo, this.matDarkMetal);
        finB.position.y = -0.34;
        finB.rotation.y = Math.PI / 2;

        const thruster = new THREE.Mesh(this.bazThrusterGeo, this.matThruster);
        thruster.position.y = -0.7;
        thruster.rotation.x = Math.PI;
        visual.thruster = thruster;

        group.add(body, nose, finA, finB, thruster);
        break;
      }

      case 'grenade': {
        const body = new THREE.Mesh(this.grenadeBodyGeo, this.matGrenadeGreen);
        const neck = new THREE.Mesh(this.grenadeNeckGeo, this.matDarkMetal);
        neck.position.y = 0.34;
        const ring = new THREE.Mesh(this.grenadeRingGeo, this.matYellowPin);
        ring.position.set(0.14, 0.42, 0);
        group.add(body, neck, ring);
        break;
      }

      case 'cluster': {
        if (isBomblet) {
          const orb = new THREE.Mesh(this.grenadeBodyGeo, this.matBombletYellow);
          orb.scale.setScalar(0.68);
          const stripe = new THREE.Mesh(this.clusterStripeGeo, this.matRed);
          stripe.scale.setScalar(0.68);
          stripe.rotation.x = Math.PI / 2;
          group.add(orb, stripe);
        } else {
          const orb = new THREE.Mesh(this.grenadeBodyGeo, this.matClusterOrange);
          orb.scale.setScalar(1.06);
          const stripe1 = new THREE.Mesh(this.clusterStripeGeo, this.matYellowPin);
          stripe1.rotation.x = Math.PI / 2;
          const stripe2 = new THREE.Mesh(this.clusterStripeGeo, this.matDarkMetal);
          stripe2.rotation.y = Math.PI / 2;
          const neck = new THREE.Mesh(this.grenadeNeckGeo, this.matDarkMetal);
          neck.position.y = 0.38;
          group.add(orb, stripe1, stripe2, neck);
        }
        break;
      }

      case 'airstrike': {
        // Nose at -Y, tail fins at +Y
        const body = new THREE.Mesh(this.bombBodyGeo, this.matBombGrey);
        const nose = new THREE.Mesh(this.bombNoseGeo, this.matRed);
        nose.position.y = -0.5;
        const finA = new THREE.Mesh(this.bombFinGeo, this.matDarkMetal);
        finA.position.y = 0.46;
        const finB = new THREE.Mesh(this.bombFinGeo, this.matDarkMetal);
        finB.position.y = 0.46;
        finB.rotation.y = Math.PI / 2;
        group.add(body, nose, finA, finB);
        break;
      }

      case 'dynamite': {
        const offsets: Array<[number, number]> = [
          [0, 0.13],
          [-0.12, -0.09],
          [0.12, -0.09],
        ];
        for (const [ox, oz] of offsets) {
          const stick = new THREE.Mesh(this.dynamiteStickGeo, this.matDynamiteRed);
          stick.position.set(ox, 0, oz);
          group.add(stick);
        }
        const bandTop = new THREE.Mesh(this.dynamiteBandGeo, this.matDarkMetal);
        bandTop.position.y = 0.22;
        const bandBot = new THREE.Mesh(this.dynamiteBandGeo, this.matDarkMetal);
        bandBot.position.y = -0.22;

        const fuse = new THREE.Mesh(this.dynamiteFuseGeo, this.matFuseRope);
        fuse.position.set(0.05, 0.54, 0);
        fuse.rotation.z = -0.25;

        const spark = new THREE.Mesh(this.sparkGeo, this.matSparkWhite);
        spark.position.set(0.11, 0.72, 0);
        visual.spark = spark;

        group.add(bandTop, bandBot, fuse, spark);
        break;
      }

      case 'mortar': {
        const body = new THREE.Mesh(this.mortarBodyGeo, this.matOlive);
        const nose = new THREE.Mesh(this.bazNoseGeo, this.matBrass);
        nose.scale.set(1.2, 0.9, 1.2);
        nose.position.y = 0.6;
        const collar = new THREE.Mesh(this.mortarCollarGeo, this.matBrass);
        collar.rotation.x = Math.PI / 2;
        collar.position.y = 0.2;
        const finA = new THREE.Mesh(this.bazFinGeo, this.matDarkMetal);
        finA.position.y = -0.36;
        const finB = new THREE.Mesh(this.bazFinGeo, this.matDarkMetal);
        finB.position.y = -0.36;
        finB.rotation.y = Math.PI / 2;
        group.add(body, nose, collar, finA, finB);
        if (isBomblet) {
          group.scale.setScalar(0.58);
        }
        break;
      }

      case 'torpedo': {
        const body = new THREE.Mesh(this.homingBodyGeo, this.matSparkYellow);
        const nose = new THREE.Mesh(this.bazNoseGeo, this.matRed);
        nose.scale.set(0.85, 1.15, 0.85);
        nose.position.y = 0.74;
        const finA = new THREE.Mesh(this.bazFinGeo, this.matBrass);
        finA.position.y = -0.5;
        const finB = new THREE.Mesh(this.bazFinGeo, this.matBrass);
        finB.position.y = -0.5;
        finB.rotation.y = Math.PI / 2;
        group.add(body, nose, finA, finB);
        break;
      }

      case 'depth_charge': {
        const body = new THREE.Mesh(this.canisterBodyGeo, this.matDarkMetal);
        body.scale.setScalar(1.35);
        for (const y of [-0.3, 0.3]) {
          const band = new THREE.Mesh(this.canisterBandGeo, this.matRed);
          band.scale.setScalar(1.35);
          band.position.y = y;
          group.add(band);
        }
        group.add(body);
        break;
      }

      case 'homing': {
        const body = new THREE.Mesh(this.homingBodyGeo, this.matBombGrey);
        const nose = new THREE.Mesh(this.bazNoseGeo, this.matCyanTip);
        nose.scale.set(0.85, 1.15, 0.85);
        nose.position.y = 0.74;
        const finA = new THREE.Mesh(this.bazFinGeo, this.matCyanTip);
        finA.scale.set(0.85, 0.9, 1);
        finA.position.y = -0.38;
        const finB = new THREE.Mesh(this.bazFinGeo, this.matCyanTip);
        finB.scale.set(0.85, 0.9, 1);
        finB.position.y = -0.38;
        finB.rotation.y = Math.PI / 2;
        const thruster = new THREE.Mesh(this.bazThrusterGeo, this.matCyanGlow);
        thruster.position.y = -0.76;
        thruster.rotation.x = Math.PI;
        visual.thruster = thruster;
        group.add(body, nose, finA, finB, thruster);
        break;
      }

      case 'banana': {
        const crescent = new THREE.Mesh(this.bananaArcGeo, this.matBananaYellow);
        crescent.rotation.z = -Math.PI * 0.42;
        const stem = new THREE.Mesh(this.bananaTipGeo, this.matBananaStem);
        stem.position.set(0.42, 0.08, 0);
        stem.rotation.z = -0.35;
        const tip = new THREE.Mesh(this.bananaTipGeo, this.matBananaStem);
        tip.position.set(-0.38, 0.22, 0);
        tip.rotation.z = 1.1;
        group.add(crescent, stem, tip);
        if (isBomblet) {
          group.scale.setScalar(0.62);
        }
        break;
      }

      case 'holy_grenade': {
        const orb = new THREE.Mesh(this.holyOrbGeo, this.matHolyGold);
        const band = new THREE.Mesh(this.clusterStripeGeo, this.matRed);
        band.scale.setScalar(1.1);
        band.rotation.x = Math.PI / 2;
        const crossV = new THREE.Mesh(this.holyCrossVGeo, this.matHolyGold);
        crossV.position.y = 0.56;
        const crossH = new THREE.Mesh(this.holyCrossHGeo, this.matHolyGold);
        crossH.position.y = 0.62;
        const halo = new THREE.Mesh(this.holyHaloGeo, this.matHolyHalo);
        halo.name = 'holy-halo';
        halo.rotation.x = Math.PI / 2;
        halo.position.y = 0.45;
        halo.visible = Boolean(proj.holySinging);
        visual.halo = halo;
        group.add(orb, band, crossV, crossH, halo);
        break;
      }

      case 'poland_rocket': {
        // Authentic Polandball canon: upside-down red on top, white on bottom!
        const topRed = new THREE.Mesh(this.polandHalfGeo, this.matRed);
        topRed.position.y = 0.24;
        const botWhite = new THREE.Mesh(this.polandHalfGeo, this.matPolandWhite);
        botWhite.position.y = -0.24;
        const nose = new THREE.Mesh(this.bazNoseGeo, this.matRed);
        nose.position.y = 0.68;
        const finA = new THREE.Mesh(this.bazFinGeo, this.matDarkMetal);
        finA.position.y = -0.4;
        const finB = new THREE.Mesh(this.bazFinGeo, this.matDarkMetal);
        finB.position.y = -0.4;
        finB.rotation.y = Math.PI / 2;
        const thruster = new THREE.Mesh(this.bazThrusterGeo, this.matThruster);
        thruster.scale.set(1.2, 1.35, 1.2);
        thruster.position.y = -0.82;
        thruster.rotation.x = Math.PI;
        visual.thruster = thruster;
        group.add(topRed, botWhite, nose, finA, finB, thruster);
        break;
      }

      case 'molotov': {
        const bottle = new THREE.Mesh(this.molotovBodyGeo, this.matAmberGlass);
        const neck = new THREE.Mesh(this.molotovNeckGeo, this.matAmberGlass);
        neck.position.y = 0.4;
        const cloth = new THREE.Mesh(this.dynamiteFuseGeo, this.matFuseRope);
        cloth.position.set(0.03, 0.58, 0);
        cloth.rotation.z = -0.2;
        const flame = new THREE.Mesh(this.sparkGeo, this.matThruster);
        flame.position.set(0.06, 0.74, 0);
        visual.spark = flame;
        group.add(bottle, neck, cloth, flame);
        break;
      }

      case 'napalm_strike': {
        // Nose at -Y, tail fins at +Y, orange incendiary warning bands
        const body = new THREE.Mesh(this.bombBodyGeo, this.matBombGrey);
        const nose = new THREE.Mesh(this.bombNoseGeo, this.matNapalmOrange);
        nose.position.y = -0.5;
        const bandTop = new THREE.Mesh(this.canisterBandGeo, this.matNapalmOrange);
        bandTop.scale.set(1.25, 0.8, 1.25);
        bandTop.position.y = 0.16;
        const bandBot = new THREE.Mesh(this.canisterBandGeo, this.matNapalmOrange);
        bandBot.scale.set(1.25, 0.8, 1.25);
        bandBot.position.y = -0.18;
        const finA = new THREE.Mesh(this.bombFinGeo, this.matDarkMetal);
        finA.position.y = 0.46;
        const finB = new THREE.Mesh(this.bombFinGeo, this.matDarkMetal);
        finB.position.y = 0.46;
        finB.rotation.y = Math.PI / 2;
        group.add(body, nose, bandTop, bandBot, finA, finB);
        break;
      }

      case 'mustard_gas': {
        const body = new THREE.Mesh(this.canisterBodyGeo, this.matOlive);
        const hazardBand = new THREE.Mesh(this.canisterBandGeo, this.matToxicBand);
        const capTop = new THREE.Mesh(this.grenadeNeckGeo, this.matDarkMetal);
        capTop.position.y = 0.42;
        const capBot = new THREE.Mesh(this.grenadeNeckGeo, this.matDarkMetal);
        capBot.position.y = -0.4;
        group.add(body, hazardBand, capTop, capBot);
        break;
      }

      case 'sticky_clay': {
        const lump = new THREE.Mesh(this.grenadeBodyGeo, this.matStickyClay);
        lump.scale.set(1.12, 0.84, 1.05);
        const led = new THREE.Mesh(this.mineLedGeo, this.matStickyLedHot);
        led.position.set(0, 0.28, 0.08);
        visual.led = led;
        group.add(lump, led);
        break;
      }

      default: {
        const fallback = new THREE.Mesh(this.grenadeBodyGeo, this.matRed);
        group.add(fallback);
        break;
      }
    }

    return visual;
  }

  private syncMines(engine: MatchView, time: number, viewerTeamIndex: number | null): void {
    const mines = engine.mines;
    const activeIds = new Set<string>();

    for (const mine of mines) {
      activeIds.add(mine.id);
      let visual = this.mineVisuals.get(mine.id);

      if (!visual) {
        visual = this.buildMineVisual(mine);
        this.mineVisuals.set(mine.id, visual);
        this.mineGroup.add(visual.group);
      }

      const owner = engine.units.find((u) => u.id === mine.ownerId);
      const isFriendlyMine = viewerTeamIndex !== null && owner?.teamIndex === viewerTeamIndex;
      visual.group.visible =
        viewerTeamIndex === null ||
        isFriendlyMine ||
        engine.fog.isPointVisible(viewerTeamIndex, mine.pos);

      // Seat flat cylinder slightly toward ground bottom of MINE_RADIUS (0.55)
      visual.group.position.set(mine.pos.x, mine.pos.y - 0.4, mine.pos.z);

      if (mine.triggered) {
        const on = Math.sin(time * 26) > 0;
        visual.ledMat.color.setHex(on ? 0xff1e1e : 0x550808);
      } else if (mine.armed) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 3.0);
        visual.ledMat.color.setRGB(0.08 + pulse * 0.14, 0.35 + pulse * 0.65, 0.16 + pulse * 0.32);
      } else {
        // Dim amber while arming
        visual.ledMat.color.setHex(0x8c5a12);
      }
    }

    for (const [id, visual] of this.mineVisuals) {
      if (!activeIds.has(id)) {
        this.mineGroup.remove(visual.group);
        visual.ledMat.dispose();
        this.mineVisuals.delete(id);
      }
    }
  }

  private buildMineVisual(mine: MineState): MineVisual {
    const group = new THREE.Group();
    group.name = `mine-${mine.id}`;

    const body = new THREE.Mesh(this.mineBodyGeo, this.matMineBody);
    const rim = new THREE.Mesh(this.mineRimGeo, this.matMineRim);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.04;

    const ledMat = new THREE.MeshBasicMaterial({ color: 0x8c5a12 });
    const led = new THREE.Mesh(this.mineLedGeo, ledMat);
    led.position.y = 0.18;

    group.add(body, rim, led);
    return { group, ledMat };
  }

  private syncCrates(engine: MatchView, time: number, viewerTeamIndex: number | null): void {
    const crates = engine.crates;
    const activeIds = new Set<string>();

    for (const crate of crates) {
      activeIds.add(crate.id);
      let visual = this.crateVisuals.get(crate.id);

      if (!visual || visual.kind !== crate.kind) {
        if (visual) {
          this.crateGroup.remove(visual.group);
        }
        visual = this.buildCrateVisual(crate);
        this.crateVisuals.set(crate.id, visual);
        this.crateGroup.add(visual.group);
      }

      visual.group.visible =
        viewerTeamIndex === null || engine.fog.isPointVisible(viewerTeamIndex, crate.pos);

      visual.group.position.set(crate.pos.x, crate.pos.y, crate.pos.z);
      visual.chuteGroup.visible = crate.parachuting;

      if (crate.parachuting) {
        visual.group.rotation.z = Math.sin(time * 3.1) * 0.12;
        visual.group.rotation.x = Math.cos(time * 2.4) * 0.07;
      } else {
        visual.group.rotation.set(0, 0, 0);
      }
    }

    for (const [id, visual] of this.crateVisuals) {
      if (!activeIds.has(id)) {
        this.crateGroup.remove(visual.group);
        this.crateVisuals.delete(id);
      }
    }
  }

  private syncCritters(
    engine: MatchView,
    time: number,
    viewerTeamIndex: number | null,
  ): void {
    const critters = engine.activeCritters;
    const activeIds = new Set<string>();

    for (const critter of critters) {
      activeIds.add(critter.id);
      let mesh = this.critterMeshes.get(critter.id);

      if (!mesh || mesh.userData.kind !== critter.kind) {
        if (mesh) {
          this.critterGroup.remove(mesh);
        }
        mesh = this.createCritterMesh(critter.kind);
        mesh.name = `critter-${critter.id}`;
        mesh.userData.kind = critter.kind;
        this.critterMeshes.set(critter.id, mesh);
        this.critterGroup.add(mesh);
      }

      const visible =
        viewerTeamIndex === null ||
        critter.ownerTeamIndex === viewerTeamIndex ||
        engine.fog.isPointVisible(viewerTeamIndex, critter.pos);
      mesh.visible = visible;
      if (!visible) continue;

      mesh.position.set(critter.pos.x, critter.pos.y, critter.pos.z);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.y = critter.yaw;

      const isFlyingCritter =
        (critter.kind === 'hussar' && critter.flying) || critter.kind === 'falcon';
      if (isFlyingCritter) {
        mesh.rotation.x = -critter.pitch;
        mesh.rotation.z = 0;
      } else if (critter.kind === 'babushka') {
        mesh.rotation.x = 0;
        mesh.rotation.z = Math.sin(time * 10) * 0.14;
      } else {
        mesh.rotation.x = 0;
        mesh.rotation.z = 0;
      }

      this.animateCritterMesh(mesh, critter, time);
    }

    for (const [id, mesh] of this.critterMeshes) {
      if (!activeIds.has(id)) {
        this.critterGroup.remove(mesh);
        this.critterMeshes.delete(id);
      }
    }
  }

  private syncDisasters(
    engine: MatchView,
    time: number,
    viewerTeamIndex: number | null,
  ): void {
    const disasters = engine.activeDisasters;
    const activeIds = new Set<string>();

    for (const d of disasters) {
      if (d.phase === 'done') continue;
      // Earthquake & Meteor Barrage have no persistent world mesh (meteors render via syncProjectiles)
      if (d.kind === 'earthquake' || d.kind === 'meteor_barrage') continue;

      activeIds.add(d.id);
      let visual = this.disasterVisuals.get(d.id);
      if (!visual || visual.kind !== d.kind) {
        if (visual) {
          this.disposeDisasterVisual(visual);
        }
        visual = this.buildDisasterVisual(d);
        this.disasterVisuals.set(d.id, visual);
        this.disasterGroup.add(visual.group);
      }

      const visible =
        viewerTeamIndex === null ||
        d.ownerTeamIndex === viewerTeamIndex ||
        engine.fog.isPointVisible(viewerTeamIndex, d.pos) ||
        engine.fog.isPointVisible(viewerTeamIndex, d.target);
      visual.group.visible = visible;
      if (!visible) continue;

      if (d.kind === 'obelisk') {
        visual.group.position.set(d.pos.x, d.pos.y, d.pos.z);
        visual.group.rotation.y = Math.sin(time * 1.4) * 0.08;
      } else if (d.kind === 'orbital_laser') {
        visual.group.position.set(0, 0, 0);
        const isLock = d.phase === 'lock';
        const isBeam = d.phase === 'beam';
        if (visual.lockGroup) {
          visual.lockGroup.visible = isLock;
          if (isLock) {
            visual.lockGroup.position.set(d.target.x, d.target.y + 0.2, d.target.z);
            if (visual.lockOuter) visual.lockOuter.rotation.z = time * 2.4;
            if (visual.lockInner) visual.lockInner.rotation.z = -time * 3.8;
          }
        }
        if (visual.beamGroup) {
          visual.beamGroup.visible = isBeam;
          if (isBeam) {
            const topY = engine.grid.sizeY + 30;
            const headY = d.pos.y;
            const height = Math.max(2, topY - headY);
            const midY = headY + height * 0.5;
            const pulse = 0.92 + Math.sin(time * 32) * 0.12;
            if (visual.beamCore) {
              visual.beamCore.position.set(d.target.x, midY, d.target.z);
              visual.beamCore.scale.set(0.85 * pulse, height, 0.85 * pulse);
            }
            if (visual.beamOuter) {
              visual.beamOuter.position.set(d.target.x, midY, d.target.z);
              visual.beamOuter.scale.set(2.6 * pulse, height, 2.6 * pulse);
            }
            if (visual.beamBurnRing) {
              visual.beamBurnRing.position.set(d.target.x, headY + 0.16, d.target.z);
              visual.beamBurnRing.scale.setScalar(3.4 + Math.sin(time * 24) * 0.35);
            }
          }
        }
      } else if (d.kind === 'bomb_500kg') {
        visual.group.position.set(0, 0, 0);
        const isBeacon = d.phase === 'beacon';
        const isFalling = d.phase === 'falling';
        const isEmbedded = d.phase === 'embedded';

        if (visual.beaconGroup) {
          visual.beaconGroup.visible = isBeacon;
          if (isBeacon) {
            visual.beaconGroup.position.set(d.target.x, d.target.y + 0.15, d.target.z);
            if (visual.beaconRing) {
              visual.beaconRing.scale.setScalar(2.4 + Math.sin(time * 12) * 0.45);
            }
          }
        }
        if (visual.warheadGroup) {
          visual.warheadGroup.visible = isFalling || isEmbedded;
          if (isFalling) {
            visual.warheadGroup.position.set(d.pos.x, d.pos.y, d.pos.z);
            const speed = Math.hypot(d.vel.x, d.vel.y, d.vel.z);
            if (speed > 1e-4) {
              this.tmpDir.set(d.vel.x / speed, d.vel.y / speed, d.vel.z / speed);
            } else {
              this.tmpDir.copy(DOWN_AXIS);
            }
            this.tmpQuat.setFromUnitVectors(DOWN_AXIS, this.tmpDir);
            visual.warheadGroup.quaternion.copy(this.tmpQuat);
            if (visual.bombTrail) {
              visual.bombTrail.visible = true;
              visual.bombTrail.scale.set(1, 0.85 + Math.sin(time * 38) * 0.28, 1);
            }
            if (visual.bombGlint) visual.bombGlint.visible = false;
            if (visual.bombDangerRing) visual.bombDangerRing.visible = false;
          } else if (isEmbedded) {
            visual.warheadGroup.position.set(d.pos.x, d.pos.y + 0.65, d.pos.z);
            visual.warheadGroup.quaternion.identity();
            if (visual.bombTrail) visual.bombTrail.visible = false;
            if (visual.bombGlint && visual.bombGlintMat) {
              visual.bombGlint.visible = true;
              const hot = Math.sin(time * 28) > 0;
              visual.bombGlintMat.color.setHex(hot ? 0xff2a2a : 0x7f1d1d);
              visual.bombGlint.scale.setScalar(hot ? 1.35 : 0.7);
            }
            if (visual.bombDangerRing) {
              visual.bombDangerRing.visible = true;
              visual.bombDangerRing.scale.setScalar(3.5 + Math.sin(time * 18) * 0.85);
            }
          }
        }
      }
    }

    for (const [id, visual] of this.disasterVisuals) {
      if (!activeIds.has(id)) {
        this.disposeDisasterVisual(visual);
        this.disasterVisuals.delete(id);
      }
    }
  }

  private buildDisasterVisual(d: DisasterState): DisasterVisual {
    const group = new THREE.Group();
    group.name = `disaster-${d.id}`;
    group.userData.kind = d.kind;
    const visual: DisasterVisual = { group, kind: d.kind, disposables: [] };

    if (d.kind === 'obelisk') {
      const plinth = new THREE.Mesh(this.obeliskPlinthGeo, this.matMarble);
      plinth.position.y = 0.38;
      const column = new THREE.Mesh(this.obeliskColumnGeo, this.matMarble);
      column.position.y = 5.3;
      const cap = new THREE.Mesh(this.obeliskCapGeo, this.matObeliskGold);
      cap.position.y = 10.95;
      cap.rotation.y = Math.PI * 0.25;
      group.add(plinth, column, cap);
      return visual;
    }

    if (d.kind === 'orbital_laser') {
      const lockGroup = new THREE.Group();
      lockGroup.name = 'laser-lock';
      const lockOuter = new THREE.Mesh(this.laserLockOuterGeo, this.matLaserLock);
      lockOuter.rotation.x = -Math.PI / 2;
      const lockInner = new THREE.Mesh(this.laserLockInnerGeo, this.matLaserLock);
      lockInner.rotation.x = -Math.PI / 2;
      lockInner.position.y = 0.05;
      const lockLine = new THREE.Mesh(this.unitOpenCylinderGeo, this.matLaserOuter);
      lockLine.scale.set(0.18, 48, 0.18);
      lockLine.position.y = 24;
      lockGroup.add(lockOuter, lockInner, lockLine);
      visual.lockGroup = lockGroup;
      visual.lockOuter = lockOuter;
      visual.lockInner = lockInner;

      const beamGroup = new THREE.Group();
      beamGroup.name = 'laser-beam';
      beamGroup.visible = false;
      const beamCore = new THREE.Mesh(this.unitCylinderGeo, this.matLaserCore);
      beamCore.name = 'laser-beam-core';
      const beamOuter = new THREE.Mesh(this.unitOpenCylinderGeo, this.matLaserOuter);
      beamOuter.name = 'laser-beam-outer';
      const beamBurnRing = new THREE.Mesh(this.shockwaveRingGeo, this.matLaserLock);
      beamBurnRing.rotation.x = -Math.PI / 2;
      beamGroup.add(beamCore, beamOuter, beamBurnRing);
      visual.beamGroup = beamGroup;
      visual.beamCore = beamCore;
      visual.beamOuter = beamOuter;
      visual.beamBurnRing = beamBurnRing;

      group.add(lockGroup, beamGroup);
      return visual;
    }

    // 'bomb_500kg'
    const beaconGroup = new THREE.Group();
    beaconGroup.name = 'bomb-beacon';
    const beaconPillar = new THREE.Mesh(this.unitOpenCylinderGeo, this.matBombBeacon);
    beaconPillar.scale.set(0.32, 42, 0.32);
    beaconPillar.position.y = 21;
    const beaconRing = new THREE.Mesh(this.shockwaveRingGeo, this.matBombRing);
    beaconRing.rotation.x = -Math.PI / 2;
    beaconGroup.add(beaconPillar, beaconRing);
    visual.beaconGroup = beaconGroup;
    visual.beaconRing = beaconRing;

    const warheadGroup = new THREE.Group();
    warheadGroup.name = 'bomb-warhead';
    warheadGroup.visible = false;
    const body = new THREE.Mesh(this.bomb500BodyGeo, this.matDarkMetal);
    const nose = new THREE.Mesh(this.bomb500NoseGeo, this.matRed);
    nose.position.y = -1.72;
    nose.rotation.x = Math.PI;
    const finA = new THREE.Mesh(this.bomb500FinGeo, this.matDarkMetal);
    finA.position.y = 1.05;
    const finB = new THREE.Mesh(this.bomb500FinGeo, this.matDarkMetal);
    finB.position.y = 1.05;
    finB.rotation.y = Math.PI / 2;

    const trail = new THREE.Mesh(this.bomb500TrailGeo, this.matMeteorTail);
    trail.name = 'bomb-trail';
    trail.position.y = 2.55;
    trail.visible = false;

    const glintMat = new THREE.MeshBasicMaterial({ color: '#ff2a2a' });
    visual.disposables.push(glintMat);
    const glint = new THREE.Mesh(this.bomb500GlintGeo, glintMat);
    glint.name = 'bomb-glint';
    glint.position.y = 1.48;
    glint.visible = false;

    const dangerRing = new THREE.Mesh(this.shockwaveRingGeo, this.matBombRing);
    dangerRing.name = 'bomb-danger-ring';
    dangerRing.rotation.x = -Math.PI / 2;
    dangerRing.position.y = -0.5;
    dangerRing.visible = false;

    warheadGroup.add(body, nose, finA, finB, trail, glint, dangerRing);
    visual.warheadGroup = warheadGroup;
    visual.bombTrail = trail;
    visual.bombGlint = glint;
    visual.bombGlintMat = glintMat;
    visual.bombDangerRing = dangerRing;

    group.add(beaconGroup, warheadGroup);
    return visual;
  }

  private disposeDisasterVisual(visual: DisasterVisual): void {
    this.disasterGroup.remove(visual.group);
    for (const res of visual.disposables) {
      res.dispose();
    }
    visual.disposables.length = 0;
  }

  private animateCritterMesh(mesh: THREE.Group, critter: CritterState, time: number): void {
    if (critter.kind === 'hussar') {
      const wingLeft = mesh.getObjectByName('wing-left');
      const wingRight = mesh.getObjectByName('wing-right');
      if (wingLeft && wingRight) {
        if (critter.flying) {
          const flap = Math.sin(time * 22) * 0.52;
          wingLeft.rotation.set(0, 0, 0.18 + flap);
          wingRight.rotation.set(0, 0, -0.18 - flap);
        } else {
          // Folded neatly along the back while trotting on land
          wingLeft.rotation.set(0.25, -1.05, 0.95);
          wingRight.rotation.set(0.25, 1.05, -0.95);
        }
      }
    } else if (critter.kind === 'falcon') {
      const wingLeft = mesh.getObjectByName('wing-left');
      const wingRight = mesh.getObjectByName('wing-right');
      if (wingLeft && wingRight) {
        const flap = Math.sin(time * 18) * 0.5;
        wingLeft.rotation.set(0, -0.18, flap);
        wingRight.rotation.set(0, 0.18, -flap);
      }
    } else if (critter.kind === 'babushka') {
      const cane = mesh.getObjectByName('babushka-cane');
      if (cane) {
        cane.rotation.x = Math.sin(time * 10) * 0.35;
      }
    } else if (critter.kind === 'bison') {
      const gallop = Math.sin(time * 16) * 0.45;
      const legFl = mesh.getObjectByName('leg-fl');
      const legFr = mesh.getObjectByName('leg-fr');
      const legBl = mesh.getObjectByName('leg-bl');
      const legBr = mesh.getObjectByName('leg-br');
      if (legFl) legFl.rotation.x = gallop;
      if (legFr) legFr.rotation.x = gallop * 0.85;
      if (legBl) legBl.rotation.x = -gallop;
      if (legBr) legBr.rotation.x = -gallop * 0.85;
    }
  }

  private createCritterMesh(kind: CritterKind): THREE.Group {
    const group = new THREE.Group();

    switch (kind) {
      case 'ram':
      case 'hussar': {
        // Fluffy white clustered wool body
        const woolClusters: Array<[number, number, number, number]> = [
          [0, 0.08, 0, 1.05],
          [0.24, 0.12, 0.18, 0.78],
          [-0.24, 0.12, 0.18, 0.78],
          [0.22, 0.1, -0.24, 0.82],
          [-0.22, 0.1, -0.24, 0.82],
          [0, 0.32, -0.05, 0.74],
        ];
        for (const [wx, wy, wz, s] of woolClusters) {
          const puff = new THREE.Mesh(this.critterWoolGeo, this.matWoolWhite);
          puff.position.set(wx, wy, wz);
          puff.scale.setScalar(s);
          group.add(puff);
        }

        // Dark charcoal head facing +Z
        const head = new THREE.Mesh(this.critterHeadGeo, this.matCritterCharcoal);
        head.position.set(0, 0.18, 0.56);
        head.scale.set(0.95, 0.9, 1.15);
        group.add(head);

        // Eyes
        for (const side of [-1, 1]) {
          const eyeWhite = new THREE.Mesh(this.critterEyeGeo, this.matCritterWhite);
          eyeWhite.position.set(side * 0.14, 0.25, 0.82);
          const pupil = new THREE.Mesh(this.critterEyeGeo, this.matCritterBlack);
          pupil.scale.setScalar(0.55);
          pupil.position.set(side * 0.14, 0.25, 0.87);
          group.add(eyeWhite, pupil);

          // Curved gold horns
          const horn = new THREE.Mesh(this.critterHornGeo, this.matCritterGold);
          horn.position.set(side * 0.28, 0.32, 0.5);
          horn.rotation.set(0.3, side * 0.7, side * 0.4);
          group.add(horn);
        }

        // 4 short dark legs
        const legCoords: Array<[number, number]> = [
          [0.24, 0.28],
          [-0.24, 0.28],
          [0.24, -0.28],
          [-0.24, -0.28],
        ];
        for (const [lx, lz] of legCoords) {
          const leg = new THREE.Mesh(this.critterLegGeo, this.matCritterCharcoal);
          leg.position.set(lx, -0.42, lz);
          group.add(leg);
        }

        if (kind === 'hussar') {
          // Crimson Polish Hussar cape draped over the back
          const cape = new THREE.Mesh(this.critterCapeGeo, this.matHussarCrimson);
          cape.position.set(0, 0.44, -0.18);
          cape.rotation.x = 0.22;
          group.add(cape);

          // Twin articulated feathered wings ('wing-left', 'wing-right')
          const wingDefs: Array<{ name: 'wing-left' | 'wing-right'; sign: number }> = [
            { name: 'wing-left', sign: 1 },
            { name: 'wing-right', sign: -1 },
          ];
          for (const { name, sign } of wingDefs) {
            const wing = new THREE.Group();
            wing.name = name;
            wing.position.set(sign * 0.34, 0.38, -0.1);

            // Gold structural wing spar
            const spar = new THREE.Mesh(this.critterWingBladeGeo, this.matCritterGold);
            spar.position.set(sign * 0.45, 0.04, 0);
            spar.scale.set(0.95, 0.85, 0.36);
            wing.add(spar);

            // Layered white-and-gold feathers
            for (let f = 0; f < 4; f++) {
              const feather = new THREE.Mesh(
                this.critterFeatherGeo,
                f % 2 === 0 ? this.matHussarFeather : this.matCritterGold,
              );
              feather.position.set(sign * (0.34 + f * 0.22), 0.02 - f * 0.015, -0.12 - f * 0.06);
              feather.scale.set(1.15 - f * 0.1, 1, 1.2);
              feather.rotation.y = sign * (-0.12 * f);
              wing.add(feather);
            }

            // Default folded posture on the back until flying === true
            wing.rotation.set(0.25, -sign * 1.05, sign * 0.95);
            group.add(wing);
          }
        }
        break;
      }

      case 'babushka': {
        // Cozy round shawl-draped lower skirt/body
        const skirt = new THREE.Mesh(this.critterKerchiefGeo, this.matBabushkaShawl);
        skirt.position.set(0, -0.22, 0);
        skirt.scale.set(1.25, 1.35, 1.25);
        group.add(skirt);

        // Floral golden apron band across front
        const apron = new THREE.Mesh(this.critterWoolGeo, this.matBabushkaFloral);
        apron.position.set(0, -0.18, 0.22);
        apron.scale.set(0.75, 0.85, 0.65);
        group.add(apron);

        // Cozy crimson headscarf hood + warm face in front
        const hood = new THREE.Mesh(this.critterWoolGeo, this.matBabushkaShawl);
        hood.position.set(0, 0.34, -0.02);
        hood.scale.set(0.98, 0.96, 0.96);
        group.add(hood);

        const face = new THREE.Mesh(this.critterHeadGeo, this.matBabushkaFace);
        face.position.set(0, 0.32, 0.22);
        face.scale.set(0.82, 0.82, 0.72);
        group.add(face);

        // Glasses / eye dots
        for (const side of [-1, 1]) {
          const rim = new THREE.Mesh(this.critterEyeGeo, this.matCritterGold);
          rim.scale.set(1.3, 1.3, 0.4);
          rim.position.set(side * 0.1, 0.36, 0.44);
          const dot = new THREE.Mesh(this.critterEyeGeo, this.matCritterBlack);
          dot.scale.setScalar(0.55);
          dot.position.set(side * 0.1, 0.36, 0.47);
          group.add(rim, dot);
        }

        // Tiny wooden walking cane that tilts side-to-side as she shuffles
        const cane = new THREE.Group();
        cane.name = 'babushka-cane';
        cane.position.set(-0.48, -0.05, 0.26);
        const shaft = new THREE.Mesh(this.critterCaneGeo, this.matWoodDark);
        shaft.position.y = -0.3;
        const handle = new THREE.Mesh(this.critterHornGeo, this.matWood);
        handle.scale.setScalar(0.45);
        handle.position.set(0, 0.12, 0.04);
        cane.add(shaft, handle);
        group.add(cane);
        break;
      }

      case 'bison': {
        // Bulky dark-brown shaggy body & shoulder hump
        const hindquarters = new THREE.Mesh(this.critterWoolGeo, this.matBisonBrown);
        hindquarters.position.set(0, 0.06, -0.25);
        hindquarters.scale.set(1.15, 1.05, 1.25);
        group.add(hindquarters);

        const hump = new THREE.Mesh(this.critterWoolGeo, this.matBisonMane);
        hump.position.set(0, 0.24, 0.22);
        hump.scale.set(1.32, 1.3, 1.22);
        group.add(hump);

        // Larger shaggy head facing +Z
        const head = new THREE.Mesh(this.critterHeadGeo, this.matBisonMane);
        head.position.set(0, 0.12, 0.7);
        head.scale.set(1.18, 1.15, 1.12);
        group.add(head);

        // Pale curved horns & eyes
        for (const side of [-1, 1]) {
          const horn = new THREE.Mesh(this.critterHornGeo, this.matBisonHorn);
          horn.position.set(side * 0.34, 0.3, 0.72);
          horn.scale.setScalar(1.25);
          horn.rotation.set(-0.35, side * 0.55, side * 0.25);
          group.add(horn);

          const eye = new THREE.Mesh(this.critterEyeGeo, this.matCritterWhite);
          eye.position.set(side * 0.18, 0.16, 0.98);
          group.add(eye);
        }

        // 4 sturdy galloping legs
        const bisonLegs: Array<{ name: string; x: number; z: number }> = [
          { name: 'leg-fl', x: 0.3, z: 0.38 },
          { name: 'leg-fr', x: -0.3, z: 0.38 },
          { name: 'leg-bl', x: 0.28, z: -0.38 },
          { name: 'leg-br', x: -0.28, z: -0.38 },
        ];
        for (const { name, x, z } of bisonLegs) {
          const leg = new THREE.Mesh(this.critterLegGeo, this.matBisonMane);
          leg.name = name;
          leg.scale.set(1.35, 1.1, 1.35);
          leg.position.set(x, -0.44, z);
          group.add(leg);
        }
        break;
      }

      case 'falcon': {
        // Sleek golden-brown aerodynamic body elongated along +Z
        const body = new THREE.Mesh(this.critterWoolGeo, this.matFalconGold);
        body.scale.set(0.76, 0.64, 1.55);
        group.add(body);

        const head = new THREE.Mesh(this.critterHeadGeo, this.matFalconGold);
        head.position.set(0, 0.14, 0.56);
        head.scale.set(0.8, 0.76, 0.9);
        group.add(head);

        // Pointed golden beak along +Z
        const beak = new THREE.Mesh(this.critterBeakGeo, this.matCritterGold);
        beak.rotation.x = Math.PI / 2;
        beak.position.set(0, 0.1, 0.9);
        group.add(beak);

        for (const side of [-1, 1]) {
          const eye = new THREE.Mesh(this.critterEyeGeo, this.matCritterBlack);
          eye.position.set(side * 0.15, 0.2, 0.7);
          group.add(eye);
        }

        // Red messenger ribbon trailing behind (-Z)
        const ribbon = new THREE.Mesh(this.critterRibbonGeo, this.matHussarCrimson);
        ribbon.position.set(0, -0.05, -0.78);
        ribbon.rotation.x = -0.14;
        group.add(ribbon);

        // Twin swept wings ('wing-left', 'wing-right')
        const falconWings: Array<{ name: 'wing-left' | 'wing-right'; sign: number }> = [
          { name: 'wing-left', sign: 1 },
          { name: 'wing-right', sign: -1 },
        ];
        for (const { name, sign } of falconWings) {
          const wing = new THREE.Group();
          wing.name = name;
          wing.position.set(sign * 0.28, 0.08, 0.08);

          const inner = new THREE.Mesh(this.critterWingBladeGeo, this.matFalconWing);
          inner.position.set(sign * 0.45, 0, -0.06);
          inner.rotation.y = sign * -0.18;
          wing.add(inner);

          const tip = new THREE.Mesh(this.critterFeatherGeo, this.matFalconGold);
          tip.position.set(sign * 0.96, 0, -0.22);
          tip.scale.set(1.2, 1, 1.3);
          tip.rotation.y = sign * -0.32;
          wing.add(tip);

          group.add(wing);
        }
        break;
      }
    }

    return group;
  }

  private buildCrateVisual(crate: CrateState): CrateVisual {
    const group = new THREE.Group();
    group.name = `crate-${crate.id}`;

    const box = new THREE.Mesh(this.crateBoxGeo, this.matWood);
    box.castShadow = true;
    box.receiveShadow = true;

    const trimTop = new THREE.Mesh(this.crateTrimGeo, this.matWoodDark);
    trimTop.position.y = 0.72;
    const trimBot = new THREE.Mesh(this.crateTrimGeo, this.matWoodDark);
    trimBot.position.y = -0.72;
    group.add(box, trimTop, trimBot);

    if (crate.kind === 'health') {
      const panelFrontBack = new THREE.Mesh(this.cratePanelGeo, this.matCream);
      const panelLeftRight = new THREE.Mesh(this.cratePanelGeo, this.matCream);
      panelLeftRight.rotation.y = Math.PI / 2;

      const crossH1 = new THREE.Mesh(this.crateCrossHGeo, this.matHealthCross);
      const crossV1 = new THREE.Mesh(this.crateCrossVGeo, this.matHealthCross);
      const crossH2 = new THREE.Mesh(this.crateCrossHGeo, this.matHealthCross);
      crossH2.rotation.y = Math.PI / 2;
      const crossV2 = new THREE.Mesh(this.crateCrossVGeo, this.matHealthCross);
      crossV2.rotation.y = Math.PI / 2;

      // Top red cross as well so tabletop camera sees it immediately
      const topCrossH = new THREE.Mesh(this.crateCrossHGeo, this.matHealthCross);
      topCrossH.rotation.x = Math.PI / 2;
      const topCrossV = new THREE.Mesh(this.crateCrossVGeo, this.matHealthCross);
      topCrossV.rotation.x = Math.PI / 2;

      group.add(
        panelFrontBack,
        panelLeftRight,
        crossH1,
        crossV1,
        crossH2,
        crossV2,
        topCrossH,
        topCrossV,
      );
    } else {
      const band = new THREE.Mesh(this.crateBandGeo, this.matWeaponGold);
      const topStar = new THREE.Mesh(this.crateStarGeo, this.matWeaponGold);
      topStar.position.y = 0.85;
      topStar.scale.set(1.2, 0.35, 1.2);
      const frontStar = new THREE.Mesh(this.crateStarGeo, this.matWeaponGold);
      frontStar.position.z = 0.78;
      frontStar.scale.set(1.0, 1.0, 0.3);
      const backStar = new THREE.Mesh(this.crateStarGeo, this.matWeaponGold);
      backStar.position.z = -0.78;
      backStar.scale.set(1.0, 1.0, 0.3);
      group.add(band, topStar, frontStar, backStar);
    }

    const chuteGroup = new THREE.Group();
    chuteGroup.name = 'parachute';
    const canopy = new THREE.Mesh(this.chuteCanopyGeo, this.matChuteWhite);
    canopy.position.y = 2.45;
    chuteGroup.add(canopy);

    const shroudCorners: Array<[number, number]> = [
      [0.62, 0.62],
      [-0.62, 0.62],
      [0.62, -0.62],
      [-0.62, -0.62],
    ];
    for (const [cx, cz] of shroudCorners) {
      const str = new THREE.Mesh(this.chuteStringGeo, this.matChuteString);
      str.position.set(cx * 1.15, 1.65, cz * 1.15);
      str.rotation.z = -cx * 0.42;
      str.rotation.x = cz * 0.42;
      chuteGroup.add(str);
    }

    chuteGroup.visible = crate.parachuting;
    group.add(chuteGroup);

    return { group, kind: crate.kind, chuteGroup };
  }

  private syncAimIndicator(
    engine: MatchView,
    time: number,
    fpsActive = false,
    viewerTeamIndex: number | null = null,
  ): void {
    const active = engine.getActiveUnit();
    const activeVisible =
      active !== null &&
      (viewerTeamIndex === null || engine.fog.isUnitVisibleToTeam(viewerTeamIndex, active));
    const shouldShow =
      engine.phase === 'ACTING' &&
      engine.isLocalPlayerControllingTurn() &&
      active !== null &&
      active.alive &&
      activeVisible &&
      engine.selectedWeapon !== 'airstrike' &&
      engine.selectedWeapon !== 'napalm_strike' &&
      engine.selectedWeapon !== 'teleport' &&
      engine.selectedWeapon !== 'obelisk' &&
      engine.selectedWeapon !== 'orbital_laser' &&
      engine.selectedWeapon !== 'bomb_500kg';

    this.aimGroup.visible = shouldShow;
    if (!shouldShow || !active) return;

    const aimDir = getAimDirection(active.aimYaw, active.aimPitch);
    const originX = active.pos.x;
    const originY = active.pos.y + 0.35;
    const originZ = active.pos.z;

    // Hide the 3D yellow arrow in FPS mode (center screen crosshair replaces it cleanly)
    this.aimArrowGroup.visible = !fpsActive;
    if (!fpsActive) {
      const arrowStartDist = 1.45;
      this.aimArrowGroup.position.set(
        originX + aimDir.x * arrowStartDist,
        originY + aimDir.y * arrowStartDist,
        originZ + aimDir.z * arrowStartDist,
      );
      this.tmpDir.set(aimDir.x, aimDir.y, aimDir.z).normalize();
      this.tmpQuat.setFromUnitVectors(UP_AXIS, this.tmpDir);
      this.aimArrowGroup.quaternion.copy(this.tmpQuat);

      const lengthScale = engine.isCharging
        ? 1.0 + engine.chargeRatio * 0.55
        : 1.0 + Math.sin(time * 4.5) * 0.06;
      this.aimArrowGroup.scale.set(1, lengthScale, 1);
    }

    // Launch-tangent dots: in FPS mode, hide straight shotgun dots (crosshair is exact)
    // and push ballistic arc dots slightly further out so no blobby dot blocks the reticle.
    const weapon = WEAPONS[engine.selectedWeapon];
    const gun = isGun(engine.selectedWeapon) ? GUNS[engine.selectedWeapon] : null;
    this.sightGroup.visible = gun !== null && !engine.grid.strip;
    if (gun && this.sightGroup.visible) {
      this.syncGunSight(engine, active, gun.range, fpsActive, viewerTeamIndex);
    }
    const showDots = weapon.chargeable || (gun !== null && !fpsActive && !this.sightGroup.visible);
    this.aimDotsGroup.visible = showDots;
    if (!showDots) return;

    const launchStartDist = 1.3;
    const sx = originX + aimDir.x * launchStartDist;
    const sy = originY + aimDir.y * launchStartDist;
    const sz = originZ + aimDir.z * launchStartDist;

    if (weapon.chargeable) {
      const previewRatio = engine.isCharging ? engine.chargeRatio : 0.55;
      const speed = weapon.minSpeed + (weapon.maxSpeed - weapon.minSpeed) * previewRatio;
      const vx = aimDir.x * speed;
      const vy = aimDir.y * speed;
      const vz = aimDir.z * speed;

      for (let i = 0; i < AIM_DOT_COUNT; i++) {
        const t = fpsActive
          ? 0.22 + (i / (AIM_DOT_COUNT - 1)) * 0.62
          : ((i + 1) / AIM_DOT_COUNT) * AIM_PREVIEW_DURATION;
        const px = sx + vx * t;
        const py = sy + vy * t - 0.5 * GRAVITY * t * t;
        const pz = sz + vz * t;
        this.aimDots[i].position.set(px, py, pz);
        this.aimDots[i].scale.setScalar(fpsActive ? 0.65 : 1.0);
      }
    } else {
      // Hitscan shotgun preview: crisp straight line tangent
      for (let i = 0; i < AIM_DOT_COUNT; i++) {
        const dist = 2.6 + i * 2.4;
        this.aimDots[i].position.set(
          sx + aimDir.x * dist,
          sy + aimDir.y * dist,
          sz + aimDir.z * dist,
        );
        this.aimDots[i].scale.setScalar(1.0);
      }
    }
  }

  /** The laser runs to whatever the shot would hit: red, or cyan with a bigger dot on an enemy. */
  private syncGunSight(
    engine: MatchView,
    active: UnitState,
    range: number,
    fpsActive: boolean,
    viewerTeamIndex: number | null,
  ): void {
    const seen = engine.units.filter(
      (u) => viewerTeamIndex === null || engine.fog.isUnitVisibleToTeam(viewerTeamIndex, u),
    );
    const aim = { yaw: active.aimYaw, pitch: active.aimPitch };
    const { point, unit } = gunHit(engine.grid, seen, active, aim, range);
    const onEnemy = unit !== null && unit.teamIndex !== active.teamIndex;
    this.matSight.color.set(onEnemy ? '#2ff3ff' : '#ff2e2e');

    const dir = getAimDirection(aim.yaw, aim.pitch);
    // First person looks straight down the barrel: start lower, or the beam is one dot
    const start = fpsActive ? 1.2 : 1.3;
    const width = (fpsActive ? 0.3 : 1) * this.sightScale;
    const from = this.sightBeam.position.set(
      active.pos.x + dir.x * start,
      active.pos.y + GUN_MUZZLE_Y - (fpsActive ? 0.3 : 0) + dir.y * start,
      active.pos.z + dir.z * start,
    );
    this.sightDot.position.set(point.x, point.y, point.z);
    this.tmpDir.subVectors(this.sightDot.position, from);
    const length = this.tmpDir.length();
    this.sightBeam.visible = length > 0.05;
    this.sightBeam.scale.set(width, Math.max(length, 0.05), width);
    this.sightBeam.quaternion.setFromUnitVectors(UP_AXIS, this.tmpDir.normalize());
    from.lerp(this.sightDot.position, 0.5);

    // Far away the dot grows, or it is too small to see
    const far = Math.hypot(point.x - active.pos.x, point.y - active.pos.y, point.z - active.pos.z);
    this.sightDot.scale.setScalar((onEnemy ? 1.5 : 1) * Math.max(fpsActive ? 0.4 : 1, far / 30) * this.sightScale);
  }

  setAirstrikePreview(
    visible: boolean,
    target: Vec3 | null,
    sweepYaw: number,
    grid: VoxelGrid,
    waterLevel = INITIAL_WATER_LEVEL,
    isNapalm = false,
  ): void {
    if (this.disposed) return;
    if (!visible || !target) {
      this.airstrikePreviewGroup.visible = false;
      return;
    }

    this.airstrikePreviewGroup.visible = true;
    if (isNapalm) {
      this.airstrikeRingMat.color.set('#f97316');
      this.airstrikeDropDotMat.color.set('#f97316');
      this.airstrikeDropDiscMat.color.set('#fb923c');
    } else {
      this.airstrikeRingMat.color.set('#ff2e2e');
      this.airstrikeDropDotMat.color.set('#ff4d4d');
      this.airstrikeDropDiscMat.color.set('#ffb703');
    }

    const sx = Math.sin(sweepYaw);
    const sz = Math.cos(sweepYaw);
    const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;
    const downDir: Vec3 = { x: 0, y: -1, z: 0 };

    const rayStartY = grid.sizeY + 24;
    const rayMaxDist = grid.sizeY + 34;

    for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
      const offset = (i - half) * AIRSTRIKE_SPACING;
      const tx = target.x + sx * offset;
      const tz = target.z + sz * offset;
      const hit = raycastVoxels(
        grid,
        { x: tx, y: rayStartY, z: tz },
        downDir,
        rayMaxDist,
      );

      const surfaceY = hit.hit ? Math.max(hit.point.y, waterLevel) : waterLevel;
      const py = surfaceY + 0.14;
      const marker = this.airstrikeMarkers[i];
      marker.position.set(tx, py, tz);

      if (i === Math.floor(half)) {
        this.airstrikeRing.position.set(tx, py + 0.04, tz);
      }
    }
  }

  /** Shows or hides the Homing Missile green lock-on beacon reticle at `pos`. */
  setHomingBeacon(visible: boolean, pos: Vec3 | null): void {
    if (this.disposed) return;
    if (!visible || !pos) {
      this.homingBeaconGroup.visible = false;
      return;
    }
    this.homingBeaconGroup.visible = true;
    this.homingBeaconGroup.position.set(pos.x, pos.y, pos.z);
  }

  /** Shows or hides the Teleport destination preview beam, cyan when valid and red when invalid. */
  setTeleportPreview(visible: boolean, pos: Vec3 | null, valid: boolean): void {
    if (this.disposed) return;
    if (!visible || !pos) {
      this.teleportPreviewGroup.visible = false;
      return;
    }
    this.teleportPreviewGroup.visible = true;
    this.teleportPreviewGroup.position.set(pos.x, pos.y, pos.z);
    const colorHex = valid ? 0x22d3ee : 0xef4444;
    this.teleportRingMat.color.setHex(colorHex);
    this.teleportBeamMat.color.setHex(colorHex);
  }

  /** Shows or hides the voxel-accurate Steel Bridge ghost preview (green when valid, red when invalid). */
  setBridgePreview(visible: boolean, voxels: readonly Vec3[], valid: boolean): void {
    if (this.disposed) return;
    if (!visible || voxels.length === 0) {
      this.bridgePreviewGroup.visible = false;
      return;
    }

    this.bridgePreviewGroup.visible = true;
    const mat = valid ? this.matBridgeValid : this.matBridgeInvalid;
    const count = Math.min(voxels.length, this.bridgePreviewPool.length);
    for (let i = 0; i < this.bridgePreviewPool.length; i++) {
      const cube = this.bridgePreviewPool[i];
      if (i < count) {
        const v = voxels[i];
        cube.visible = true;
        cube.material = mat;
        cube.position.set(v.x + 0.5, v.y + 0.5, v.z + 0.5);
      } else {
        cube.visible = false;
      }
    }
  }

  /** Shows or hides the surface-projected placement preview for Marble Obelisk, Orbital Laser, or 500KG Bomb. */
  setSuperStrikePreview(
    visible: boolean,
    kind: 'obelisk' | 'orbital_laser' | 'bomb_500kg' | null,
    target: Vec3 | null,
    grid?: VoxelGrid | null,
  ): void {
    if (this.disposed) return;
    if (!visible || !kind || !target) {
      this.superStrikePreviewGroup.visible = false;
      return;
    }

    let surfaceY = target.y;
    if (grid) {
      const hit = raycastVoxels(
        grid,
        { x: target.x, y: grid.sizeY + 24, z: target.z },
        { x: 0, y: -1, z: 0 },
        grid.sizeY + 34,
      );
      if (hit.hit) {
        surfaceY = hit.point.y;
      }
    }

    this.superStrikePreviewGroup.visible = true;
    this.superStrikePreviewGroup.position.set(target.x, surfaceY + 0.18, target.z);

    if (kind === 'obelisk') {
      this.superPreviewOuterMat.color.set('#facc15');
      this.superPreviewInnerMat.color.set('#facc15');
      this.superPreviewBeaconMat.color.set('#facc15');
      this.superPreviewOuterRing.scale.setScalar(8.85);
      this.superPreviewInnerRing.visible = true;
      this.superPreviewInnerRing.scale.setScalar(6.0);
      this.superPreviewBeam.visible = false;
    } else if (kind === 'orbital_laser') {
      this.superPreviewOuterMat.color.set('#38bdf8');
      this.superPreviewInnerMat.color.set('#38bdf8');
      this.superPreviewBeaconMat.color.set('#38bdf8');
      this.superPreviewBeamMat.color.set('#38bdf8');
      this.superPreviewOuterRing.scale.setScalar(3.6);
      this.superPreviewInnerRing.visible = false;
      this.superPreviewBeam.visible = true;
    } else {
      // 'bomb_500kg'
      this.superPreviewOuterMat.color.set('#ef4444');
      this.superPreviewInnerMat.color.set('#ef4444');
      this.superPreviewBeaconMat.color.set('#ef4444');
      this.superPreviewOuterRing.scale.setScalar(14.25);
      this.superPreviewInnerRing.visible = true;
      this.superPreviewInnerRing.scale.setScalar(10.0);
      this.superPreviewBeam.visible = false;
    }
  }

  handleEvents(events: readonly SimEvent[]): void {
    if (this.disposed) return;

    // Deduplicate drowning splash VFX when MatchEngine emits both UNIT_DROWNED and SPLASH at the same XZ
    const splashCounts = new Map<string, number>();
    for (const event of events) {
      if (event.type === 'SPLASH') {
        const key = `${Math.round(event.pos.x * 100)},${Math.round(event.pos.z * 100)}`;
        splashCounts.set(key, (splashCounts.get(key) ?? 0) + 1);
      }
    }

    for (const event of events) {
      switch (event.type) {
        case 'EXPLOSION':
          this.spawnExplosionVfx(event.pos, event.radius, event.rubble);
          if (event.radius >= 9.5) {
            this.spawnMushroomCloudVfx(event.pos, event.radius);
          }
          break;
        case 'SPLASH':
          this.spawnSplashVfx(event.pos, event.skip ? 0.5 : 1);
          break;
        case 'UNIT_DROWNED': {
          const key = `${Math.round(event.pos.x * 100)},${Math.round(event.pos.z * 100)}`;
          const pending = splashCounts.get(key) ?? 0;
          if (pending > 0) {
            splashCounts.set(key, pending - 1);
          } else {
            this.spawnSplashVfx(event.pos);
          }
          break;
        }
        case 'SHOTGUN_TRACE':
          this.spawnShotgunTraceVfx(event.from, event.to);
          break;
        case 'BAT_SWING':
          this.spawnBatSwingVfx(event.pos, event.dir);
          break;
        case 'UNIT_DAMAGED':
          if (event.damage > 0) this.spawnDamagePopupVfx(event.pos, event.damage, event.source);
          break;
        case 'HOLY_CHOIR':
          this.spawnHolyChoirVfx(event.pos);
          break;
        case 'SNIPER_TRACE':
          this.spawnSniperTraceVfx(event.from, event.to);
          break;
        case 'TELEPORT':
          this.spawnTeleportVfx(event.from, event.to);
          break;
        case 'TOOL_TICK':
          if (event.active) {
            this.spawnToolTickVfx(event.tool, event.pos, event.dir);
          }
          break;
        case 'POLAND_ROCKET_APEX':
          this.spawnPolandApexVfx(event.pos);
          break;
        case 'SMG_TRACE':
          this.spawnSmgTraceVfx(event.from, event.to);
          break;
        case 'MELEE_STRIKE':
          this.spawnMeleeStrikeVfx(event.kind, event.pos, event.dir);
          break;
        case 'FIRE_SHATTER':
          this.particles.burst(event.pos, event.count);
          break;
        case 'GAS_RELEASE':
          this.spawnGasReleaseVfx(event.pos, event.radius);
          this.particles.gasBurst(event.pos, event.radius);
          break;
        case 'FIRE_TICK':
          this.spawnFireTickVfx(event.pos);
          break;
        case 'POISON_TICK':
          this.spawnPoisonTickVfx(event.pos);
          break;
        case 'STICKY_ATTACH':
          this.spawnStickyAttachVfx(event.pos);
          break;
        case 'CRITTER_HOP':
          this.spawnCritterHopVfx(event.pos);
          break;
        case 'CRITTER_WING_DEPLOY':
          this.spawnCritterWingDeployVfx(event.pos);
          break;
        case 'CRITTER_LAUNCH':
          this.spawnCritterLaunchVfx(event.pos, event.kind);
          break;
        case 'BRIDGE_PLACED':
          this.spawnBridgePlacedVfx(event.pos);
          break;
        case 'CHUTE_DEPLOYED':
          this.spawnChuteDeployedVfx(event.pos);
          break;
        case 'BUFF_ACTIVATED':
          this.spawnBuffActivatedVfx(event.kind, event.pos);
          break;
        case 'UNIT_THAWED':
          this.spawnUnitThawedVfx(event.pos);
          break;
        case 'DISASTER_WARNING':
          if (
            event.kind === 'obelisk' ||
            event.kind === 'orbital_laser' ||
            event.kind === 'bomb_500kg'
          ) {
            this.spawnDisasterWarningVfx(event.kind, event.pos);
          }
          break;
        case 'OBELISK_SLAM':
          this.spawnObeliskSlamVfx(event.pos);
          break;
        case 'LASER_TICK':
          this.spawnLaserTickVfx(event.pos);
          break;
        case 'BOMB_EMBEDDED':
          this.spawnBombEmbeddedVfx(event.pos);
          break;
        case 'NUKE_DETONATED':
          this.spawnNukeFlashVfx(event.waterLevel);
          break;
        default:
          break;
      }
    }
  }

  private addTransient(effect: TransientEffect): void {
    if (this.transientEffects.length >= MAX_TRANSIENT_EFFECTS) {
      const idx = this.transientEffects.findIndex((e) => !e.isPopup);
      const evictIdx = idx >= 0 ? idx : 0;
      const evicted = this.transientEffects.splice(evictIdx, 1)[0];
      this.removeTransient(evicted);
    }

    this.vfxGroup.add(effect.object);
    this.transientEffects.push(effect);
  }

  private removeTransient(effect: TransientEffect): void {
    this.vfxGroup.remove(effect.object);
    if (effect.disposeResources) {
      effect.disposeResources();
    }
  }

  private spawnExplosionVfx(pos: Vec3, radius: number, rubble: readonly Vec3[]): void {
    const scale = Math.max(1.2, radius);

    // 1. Expanding fireball sphere
    const fireballMat = new THREE.MeshBasicMaterial({
      color: '#ffe066',
      transparent: true,
      opacity: 0.95,
    });
    const fireball = new THREE.Mesh(this.unitSphereGeo, fireballMat);
    fireball.name = 'fireball';
    fireball.position.set(pos.x, pos.y, pos.z);
    fireball.scale.setScalar(scale * 0.35);

    this.addTransient({
      object: fireball,
      age: 0,
      lifetime: 0.42,
      step: (_dt, p) => {
        const s = scale * (0.35 + 0.85 * Math.sin(p * Math.PI * 0.65));
        fireball.scale.setScalar(Math.max(0.05, s));
        fireballMat.opacity = Math.max(0, 1 - p * p);
        if (p < 0.35) {
          fireballMat.color.setHex(0xffe066);
        } else if (p < 0.7) {
          fireballMat.color.setHex(0xff7b00);
        } else {
          fireballMat.color.setHex(0xc1121f);
        }
      },
      disposeResources: () => fireballMat.dispose(),
    });

    // 2. Shockwave ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffd166',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'shockwave';
    ring.position.set(pos.x, pos.y + 0.15, pos.z);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(scale * 0.4);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.38,
      step: (_dt, p) => {
        ring.scale.setScalar(scale * (0.4 + p * 1.35));
        ringMat.opacity = Math.max(0, 0.85 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    // 3. Rising grey smoke puffs
    const smokeCount = 6;
    for (let i = 0; i < smokeCount; i++) {
      const angle = (i / smokeCount) * Math.PI * 2 + Math.random() * 0.6;
      const spread = scale * (0.2 + Math.random() * 0.35);
      const smokeMat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? '#5c6066' : '#7a7f87',
        roughness: 0.95,
        transparent: true,
        opacity: 0.72,
      });
      const puff = new THREE.Mesh(this.unitSphereGeo, smokeMat);
      puff.name = 'smoke';
      puff.position.set(
        pos.x + Math.cos(angle) * spread,
        pos.y + Math.random() * 0.6,
        pos.z + Math.sin(angle) * spread,
      );
      const vx = Math.cos(angle) * (1.2 + Math.random() * 2.2);
      const vy = 3.2 + Math.random() * 3.0;
      const vz = Math.sin(angle) * (1.2 + Math.random() * 2.2);
      const baseScale = 0.45 + Math.random() * 0.45;
      const life = 0.85 + Math.random() * 0.45;

      this.addTransient({
        object: puff,
        age: 0,
        lifetime: life,
        step: (dt, p) => {
          puff.position.x += vx * dt * (1 - p * 0.5);
          puff.position.y += vy * dt;
          puff.position.z += vz * dt * (1 - p * 0.5);
          puff.scale.setScalar(baseScale * (1 + p * 1.4));
          smokeMat.opacity = Math.max(0, 0.72 * (1 - p));
        },
        disposeResources: () => smokeMat.dispose(),
      });
    }

    // 4. Tumbling dark voxel rubble cubes (STRICTLY capped at MAX_RUBBLE_PER_BLAST = 18)
    const targetCount =
      rubble.length > 0 ? Math.min(MAX_RUBBLE_PER_BLAST, rubble.length) : Math.min(6, MAX_RUBBLE_PER_BLAST);

    for (let i = 0; i < targetCount; i++) {
      const srcPos =
        rubble.length > 0
          ? rubble[Math.floor((i * rubble.length) / targetCount)]
          : {
              x: pos.x + (Math.random() - 0.5) * 1.2,
              y: pos.y + Math.random() * 0.8,
              z: pos.z + (Math.random() - 0.5) * 1.2,
            };

      const cube = new THREE.Mesh(
        this.unitBoxGeo,
        i % 2 === 0 ? this.matRubbleDark : this.matRubbleBrown,
      );
      cube.name = 'rubble';
      cube.position.set(srcPos.x, srcPos.y, srcPos.z);

      const dx = srcPos.x - pos.x;
      const dy = srcPos.y - pos.y;
      const dz = srcPos.z - pos.z;
      const dLen = Math.hypot(dx, dy, dz);
      const outX = dLen > 0.05 ? dx / dLen : Math.cos((i / targetCount) * Math.PI * 2);
      const outZ = dLen > 0.05 ? dz / dLen : Math.sin((i / targetCount) * Math.PI * 2);

      const speed = 5.5 + Math.random() * 9.5;
      let vx = outX * speed + (Math.random() - 0.5) * 3.5;
      let vy = 7.0 + Math.random() * 10.5;
      let vz = outZ * speed + (Math.random() - 0.5) * 3.5;

      const spinX = (Math.random() - 0.5) * 12;
      const spinY = (Math.random() - 0.5) * 12;
      const spinZ = (Math.random() - 0.5) * 12;
      const cubeScale = 0.28 + Math.random() * 0.26;
      const life = 0.85 + Math.random() * 0.45;
      cube.scale.setScalar(cubeScale);

      this.addTransient({
        object: cube,
        age: 0,
        lifetime: life,
        step: (dt, p) => {
          vy -= GRAVITY * dt;
          cube.position.x += vx * dt;
          cube.position.y += vy * dt;
          cube.position.z += vz * dt;
          cube.rotation.x += spinX * dt;
          cube.rotation.y += spinY * dt;
          cube.rotation.z += spinZ * dt;
          const shrink = p > 0.7 ? Math.max(0.01, (1 - p) / 0.3) : 1;
          cube.scale.setScalar(cubeScale * shrink);
        },
      });
    }
  }

  /** Grey smoke puffs plus flag-colored confetti when a dead ball poofs. */
  spawnDeathPoofVfx(pos: Vec3, colors: readonly string[]): void {
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + Math.random() * 0.6;
      const spread = 0.3 + Math.random() * 0.4;
      const smokeMat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? '#9a9ea6' : '#c4c8ce',
        roughness: 0.95,
        transparent: true,
        opacity: 0.8,
      });
      const puff = new THREE.Mesh(this.unitSphereGeo, smokeMat);
      puff.name = 'death-smoke';
      puff.position.set(pos.x + Math.cos(angle) * spread, pos.y + Math.random() * 0.5, pos.z + Math.sin(angle) * spread);
      const vx = Math.cos(angle) * (1 + Math.random() * 1.5);
      const vy = 1.5 + Math.random() * 1.5;
      const vz = Math.sin(angle) * (1 + Math.random() * 1.5);
      const baseScale = 0.5 + Math.random() * 0.4;
      this.addTransient({
        object: puff,
        age: 0,
        lifetime: 0.7 + Math.random() * 0.4,
        step: (dt, p) => {
          puff.position.x += vx * dt * (1 - p * 0.5);
          puff.position.y += vy * dt;
          puff.position.z += vz * dt * (1 - p * 0.5);
          puff.scale.setScalar(baseScale * (1 + p * 1.2));
          smokeMat.opacity = Math.max(0, 0.8 * (1 - p));
        },
        disposeResources: () => smokeMat.dispose(),
      });
    }

    // One transient for all confetti so the per-color materials are disposed exactly once
    const confettiMats = colors.map(
      (color) => new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true }),
    );
    const confetti = new THREE.Group();
    confetti.name = 'death-confetti';
    const pieces: { mesh: THREE.Mesh; v: THREE.Vector3; spin: THREE.Vector3 }[] = [];
    for (let i = 0; i < 18; i++) {
      const mesh = new THREE.Mesh(this.confettiGeo, confettiMats[i % confettiMats.length]);
      mesh.position.set(pos.x, pos.y + 0.4, pos.z);
      mesh.scale.setScalar(0.16 + Math.random() * 0.08);
      const angle = Math.random() * Math.PI * 2;
      const horiz = 1.5 + Math.random() * 2.5;
      pieces.push({
        mesh,
        v: new THREE.Vector3(Math.cos(angle) * horiz, 5 + Math.random() * 4, Math.sin(angle) * horiz),
        spin: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
      });
      confetti.add(mesh);
    }
    this.addTransient({
      object: confetti,
      age: 0,
      lifetime: 1.2,
      step: (dt, p) => {
        for (const piece of pieces) {
          piece.v.y -= GRAVITY * 0.4 * dt;
          piece.mesh.position.addScaledVector(piece.v, dt);
          piece.mesh.rotation.x += piece.spin.x * dt;
          piece.mesh.rotation.y += piece.spin.y * dt;
          piece.mesh.rotation.z += piece.spin.z * dt;
        }
        for (const mat of confettiMats) mat.opacity = p > 0.7 ? Math.max(0, (1 - p) / 0.3) : 1;
      },
      disposeResources: () => {
        for (const mat of confettiMats) mat.dispose();
      },
    });
  }

  /** Bursts of flag-colored sparks, one after another, where a ball left the map. */
  spawnFireworksVfx(pos: Vec3, colors: readonly string[]): void {
    const palette = [...colors, '#ffd23f']; // some gold, so dark flags still read as fireworks
    FIREWORK_DELAYS.forEach((delay, burst) => {
      const at = new Float32Array(FIREWORK_SPARKS * 3);
      const vel = new Float32Array(FIREWORK_SPARKS * 3);
      const rgb = new Float32Array(FIREWORK_SPARKS * 3);
      const dir = new THREE.Vector3();
      const color = new THREE.Color();
      for (let i = 0; i < FIREWORK_SPARKS; i++) {
        dir.randomDirection().multiplyScalar(17 + Math.random() * 6).toArray(vel, i * 3);
        color.set(palette[i % palette.length]).toArray(rgb, i * 3);
      }
      const geo = new THREE.BufferGeometry();
      const position = new THREE.BufferAttribute(at, 3);
      geo.setAttribute('position', position);
      geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
      const mat = new THREE.PointsMaterial({ size: 0.8, vertexColors: true, transparent: true, depthWrite: false });
      const sparks = new THREE.Points(geo, mat);
      sparks.name = 'firework-burst';
      sparks.frustumCulled = false; // the sparks outgrow the bounds computed on the first frame
      sparks.visible = false;
      sparks.renderOrder = 5; // over the see-through water, like the fire particles
      // The first goes off at the ball, the rest higher and to the sides
      const side = Math.random() * Math.PI * 2;
      const spread = burst === 0 ? 0 : 2.5;
      sparks.position.set(pos.x + Math.cos(side) * spread, pos.y + 2 + burst * 2.5, pos.z + Math.sin(side) * spread);

      let t = -delay;
      this.addTransient({
        object: sparks,
        age: 0,
        lifetime: delay + FIREWORK_SECONDS,
        step: (dt) => {
          t += dt;
          if (t < 0) return;
          sparks.visible = true;
          const drag = Math.exp(-2.8 * dt);
          for (let i = 0; i < at.length; i++) {
            vel[i] *= drag;
            if (i % 3 === 1) vel[i] -= GRAVITY * 0.2 * dt;
            at[i] += vel[i] * dt;
          }
          position.needsUpdate = true;
          mat.opacity = Math.min(1, Math.max(0, (1 - t / FIREWORK_SECONDS) * 2));
        },
        disposeResources: () => {
          geo.dispose();
          mat.dispose();
        },
      });
    });
  }

  /** Small translucent ghost with a gold halo that rises 3 units over GHOST_SECONDS while fading. */
  spawnGhostVfx(pos: Vec3): void {
    const bodyMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.75, depthWrite: false });
    const haloMat = new THREE.MeshBasicMaterial({ color: '#ffc83d', transparent: true, opacity: 0.95, depthWrite: false });
    const ghost = new THREE.Group();
    ghost.name = 'death-ghost';
    const body = new THREE.Mesh(this.unitSphereGeo, bodyMat);
    body.scale.set(0.4, 0.5, 0.4);
    const halo = new THREE.Mesh(this.holyHaloGeo, haloMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 0.68;
    halo.scale.setScalar(0.42);
    ghost.add(body, halo);
    const startY = pos.y + 0.8;
    ghost.position.set(pos.x, startY, pos.z);
    this.addTransient({
      object: ghost,
      age: 0,
      lifetime: GHOST_SECONDS,
      step: (_dt, p) => {
        ghost.position.y = startY + 3 * p;
        bodyMat.opacity = 0.75 * (1 - p);
        haloMat.opacity = 0.95 * (1 - p);
      },
      disposeResources: () => {
        bodyMat.dispose();
        haloMat.dispose();
      },
    });
  }

  private spawnSplashVfx(pos: Vec3, size = 1): void {
    // 10 cyan-white water droplets arcing upward, fewer and lower for a skip
    const count = SPLASH_DROPLET_COUNT * size;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const droplet = new THREE.Mesh(this.unitSphereGeo, this.matDroplet);
      droplet.name = 'splash-droplet';
      droplet.position.set(pos.x, pos.y + 0.2, pos.z);

      const horiz = (2.6 + Math.random() * 4.2) * size;
      const vx = Math.cos(angle) * horiz;
      let vy = (8.5 + Math.random() * 6.5) * size;
      const vz = Math.sin(angle) * horiz;
      const baseScale = 0.16 + Math.random() * 0.14;
      const life = 0.65 + Math.random() * 0.25;
      droplet.scale.setScalar(baseScale);

      this.addTransient({
        object: droplet,
        age: 0,
        lifetime: life,
        step: (dt, p) => {
          vy -= GRAVITY * 0.85 * dt;
          droplet.position.x += vx * dt;
          droplet.position.y += vy * dt;
          droplet.position.z += vz * dt;
          droplet.scale.setScalar(Math.max(0.01, baseScale * (1 - p * 0.8)));
        },
      });
    }

    // Expanding surface ripple ring
    const rippleMat = new THREE.MeshBasicMaterial({
      color: '#e0fbfc',
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ripple = new THREE.Mesh(this.shockwaveRingGeo, rippleMat);
    ripple.name = 'splash-ripple';
    ripple.position.set(pos.x, pos.y + 0.12, pos.z);
    ripple.rotation.x = -Math.PI / 2;

    this.addTransient({
      object: ripple,
      age: 0,
      lifetime: 0.6,
      step: (_dt, p) => {
        ripple.scale.setScalar((0.6 + p * 3.4) * size);
        rippleMat.opacity = Math.max(0, 0.8 * (1 - p));
      },
      disposeResources: () => rippleMat.dispose(),
    });
  }

  private spawnShotgunTraceVfx(from: Vec3, to: Vec3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(from.x, from.y, from.z),
      new THREE.Vector3(to.x, to.y, to.z),
    ]);
    const mat = new THREE.LineBasicMaterial({
      color: '#fff3b0',
      transparent: true,
      opacity: 1.0,
    });
    const line = new THREE.Line(geo, mat);
    line.name = 'shotgun-trace';

    this.addTransient({
      object: line,
      age: 0,
      lifetime: 0.18,
      step: (_dt, p) => {
        mat.opacity = Math.max(0, 1 - p);
      },
      disposeResources: () => {
        geo.dispose();
        mat.dispose();
      },
    });
  }

  private spawnBatSwingVfx(pos: Vec3, dir: Vec3): void {
    const arcMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
    });
    const arc = new THREE.Mesh(this.batArcGeo, arcMat);
    arc.name = 'bat-swing';

    const dLen = Math.hypot(dir.x, dir.y, dir.z);
    const nx = dLen > 1e-4 ? dir.x / dLen : 0;
    const ny = dLen > 1e-4 ? dir.y / dLen : 0;
    const nz = dLen > 1e-4 ? dir.z / dLen : 1;

    arc.position.set(pos.x + nx * 1.15, pos.y + 0.35 + ny * 0.6, pos.z + nz * 1.15);
    const yaw = Math.atan2(nx, nz);
    arc.rotation.order = 'YXZ';
    arc.rotation.set(Math.PI / 2, yaw - Math.PI * 0.35, 0);

    this.addTransient({
      object: arc,
      age: 0,
      lifetime: 0.22,
      step: (dt, p) => {
        arc.scale.setScalar(0.85 + p * 0.8);
        arc.rotation.y += dt * 7.0;
        arcMat.opacity = Math.max(0, 0.95 * (1 - p));
      },
      disposeResources: () => arcMat.dispose(),
    });
  }

  private spawnDamagePopupVfx(pos: Vec3, damage: number, source: string): void {
    const amount = Math.max(1, Math.round(damage));
    if (typeof document === 'undefined') return;

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, 128, 64);
    ctx.font = '900 40px "Trebuchet MS", "Arial Black", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#141414';
    const label = `-${amount}`;
    ctx.strokeText(label, 64, 34);
    ctx.fillStyle = source === 'poison' ? '#3ddc84' : '#ff3b30';
    ctx.fillText(label, 64, 34);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;

    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      depthTest: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'damage-popup';
    sprite.position.set(pos.x, pos.y + 2.6, pos.z);
    sprite.scale.set(3.6, 1.8, 1);

    this.addTransient({
      object: sprite,
      age: 0,
      lifetime: 1.5,
      isPopup: true,
      step: (dt, p) => {
        sprite.position.y += 2.6 * dt;
        const popScale = p < 0.14 ? 0.72 + (p / 0.14) * 0.48 : 1.2 - p * 0.16;
        sprite.scale.set(3.6 * popScale, 1.8 * popScale, 1);
        mat.opacity = p < 0.6 ? 1 : Math.max(0, (1 - p) / 0.4);
      },
      disposeResources: () => {
        texture.dispose();
        mat.map = null;
        mat.dispose();
      },
    });
  }

  private spawnHolyChoirVfx(pos: Vec3): void {
    // Golden expanding light ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffe066',
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'holy-ring';
    ring.position.set(pos.x, pos.y + 0.3, pos.z);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(0.8);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 1.15,
      step: (_dt, p) => {
        ring.scale.setScalar(0.8 + p * 6.5);
        ringMat.opacity = Math.max(0, 0.95 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    // Rising golden sparkle motes
    const moteCount = 8;
    for (let i = 0; i < moteCount; i++) {
      const angle = (i / moteCount) * Math.PI * 2 + Math.random() * 0.4;
      const radius = 0.6 + Math.random() * 1.4;
      const moteMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#fff3a1' : '#ffd166',
        transparent: true,
        opacity: 0.95,
      });
      const mote = new THREE.Mesh(this.sparkGeo, moteMat);
      mote.name = 'holy-sparkle';
      mote.position.set(
        pos.x + Math.cos(angle) * radius,
        pos.y + 0.3 + Math.random() * 0.5,
        pos.z + Math.sin(angle) * radius,
      );
      const vy = 3.5 + Math.random() * 3.0;
      const baseScale = 0.7 + Math.random() * 0.6;
      const life = 0.85 + Math.random() * 0.45;

      this.addTransient({
        object: mote,
        age: 0,
        lifetime: life,
        step: (dt, p) => {
          mote.position.y += vy * dt;
          mote.rotation.y += dt * 6;
          mote.scale.setScalar(baseScale * (1 - p * 0.6));
          moteMat.opacity = Math.max(0, 0.95 * (1 - p));
        },
        disposeResources: () => moteMat.dispose(),
      });
    }
  }

  private spawnSniperTraceVfx(from: Vec3, to: Vec3): void {
    const startVec = new THREE.Vector3(from.x, from.y, from.z);
    const endVec = new THREE.Vector3(to.x, to.y, to.z);

    // High-contrast crimson outer beam + crisp white core line fading over 0.45s
    const outerGeo = new THREE.BufferGeometry().setFromPoints([startVec, endVec]);
    const outerMat = new THREE.LineBasicMaterial({
      color: '#ff2a55',
      transparent: true,
      opacity: 1.0,
    });
    const outerLine = new THREE.Line(outerGeo, outerMat);
    outerLine.name = 'sniper-trace';

    const coreGeo = new THREE.BufferGeometry().setFromPoints([
      startVec.clone().add(new THREE.Vector3(0, 0.04, 0)),
      endVec.clone().add(new THREE.Vector3(0, 0.04, 0)),
    ]);
    const coreMat = new THREE.LineBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
    });
    const coreLine = new THREE.Line(coreGeo, coreMat);
    outerLine.add(coreLine);

    this.addTransient({
      object: outerLine,
      age: 0,
      lifetime: 0.45,
      step: (_dt, p) => {
        const fade = Math.max(0, 1 - p * p);
        outerMat.opacity = fade;
        coreMat.opacity = fade * 0.95;
      },
      disposeResources: () => {
        outerGeo.dispose();
        outerMat.dispose();
        coreGeo.dispose();
        coreMat.dispose();
      },
    });
  }

  private spawnTeleportVfx(from: Vec3, to: Vec3): void {
    for (const endpoint of [from, to]) {
      const colMat = new THREE.MeshBasicMaterial({
        color: '#22d3ee',
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const col = new THREE.Mesh(this.beamCylinderGeo, colMat);
      col.name = 'teleport-column';
      col.position.set(endpoint.x, endpoint.y + 2.4, endpoint.z);

      this.addTransient({
        object: col,
        age: 0,
        lifetime: 0.52,
        step: (_dt, p) => {
          const r = 1.0 - p * 0.55;
          col.scale.set(r, 1.0 + p * 0.45, r);
          colMat.opacity = Math.max(0, 0.78 * (1 - p));
        },
        disposeResources: () => colMat.dispose(),
      });

      const ringMat = new THREE.MeshBasicMaterial({
        color: '#67e8f9',
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
      ring.name = 'teleport-ring';
      ring.position.set(endpoint.x, endpoint.y + 0.16, endpoint.z);
      ring.rotation.x = -Math.PI / 2;

      this.addTransient({
        object: ring,
        age: 0,
        lifetime: 0.45,
        step: (_dt, p) => {
          ring.scale.setScalar(0.8 + p * 2.6);
          ringMat.opacity = Math.max(0, 0.9 * (1 - p));
        },
        disposeResources: () => ringMat.dispose(),
      });
    }
  }

  private spawnToolTickVfx(
    tool: 'blowtorch' | 'drill' | 'jetpack',
    pos: Vec3,
    dir: Vec3,
  ): void {
    if (tool === 'blowtorch') {
      const dLen = Math.hypot(dir.x, dir.y, dir.z);
      const nx = dLen > 1e-4 ? dir.x / dLen : 1;
      const ny = dLen > 1e-4 ? dir.y / dLen : 0;
      const nz = dLen > 1e-4 ? dir.z / dLen : 0;

      const flameMat = new THREE.MeshBasicMaterial({
        color: Math.random() > 0.4 ? '#ff7b00' : '#ffd166',
        transparent: true,
        opacity: 0.9,
      });
      const flame = new THREE.Mesh(this.unitSphereGeo, flameMat);
      flame.name = 'blowtorch-flame';
      flame.position.set(pos.x + nx * 1.1, pos.y + 0.25 + ny * 1.1, pos.z + nz * 1.1);
      const baseScale = 0.28 + Math.random() * 0.2;
      flame.scale.setScalar(baseScale);

      this.addTransient({
        object: flame,
        age: 0,
        lifetime: 0.2,
        step: (dt, p) => {
          flame.position.x += nx * 7.5 * dt;
          flame.position.y += (ny * 7.5 + 1.4) * dt;
          flame.position.z += nz * 7.5 * dt;
          flame.scale.setScalar(baseScale * (1 + p * 1.2));
          flameMat.opacity = Math.max(0, 0.9 * (1 - p));
        },
        disposeResources: () => flameMat.dispose(),
      });
    } else if (tool === 'drill') {
      for (let i = 0; i < 3; i++) {
        const angle = Math.random() * Math.PI * 2;
        const dustMat = new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? '#7f5539' : '#584234',
          roughness: 0.95,
          transparent: true,
          opacity: 0.85,
        });
        const dust = new THREE.Mesh(this.unitBoxGeo, dustMat);
        dust.name = 'drill-dust';
        dust.position.set(pos.x, pos.y - 0.5, pos.z);
        const vx = Math.cos(angle) * (2.0 + Math.random() * 2.5);
        let vy = 3.2 + Math.random() * 2.6;
        const vz = Math.sin(angle) * (2.0 + Math.random() * 2.5);
        const baseScale = 0.2 + Math.random() * 0.14;
        dust.scale.setScalar(baseScale);

        this.addTransient({
          object: dust,
          age: 0,
          lifetime: 0.34,
          step: (dt, p) => {
            vy -= GRAVITY * 0.55 * dt;
            dust.position.x += vx * dt;
            dust.position.y += vy * dt;
            dust.position.z += vz * dt;
            dust.rotation.x += dt * 9;
            dust.rotation.z += dt * 7;
            dustMat.opacity = Math.max(0, 0.85 * (1 - p));
          },
          disposeResources: () => dustMat.dispose(),
        });
      }
    } else {
      // Jetpack twin fiery exhaust puffs below unit
      for (const side of [-0.38, 0.38]) {
        const puffMat = new THREE.MeshBasicMaterial({
          color: Math.random() > 0.35 ? '#ff9f1c' : '#ffe066',
          transparent: true,
          opacity: 0.88,
        });
        const puff = new THREE.Mesh(this.unitSphereGeo, puffMat);
        puff.name = 'jetpack-exhaust';
        puff.position.set(pos.x + side, pos.y - 0.85, pos.z);
        const baseScale = 0.26 + Math.random() * 0.14;
        puff.scale.setScalar(baseScale);

        this.addTransient({
          object: puff,
          age: 0,
          lifetime: 0.24,
          step: (dt, p) => {
            puff.position.y -= 6.5 * dt;
            puff.scale.setScalar(baseScale * (1 + p * 1.1));
            puffMat.opacity = Math.max(0, 0.88 * (1 - p));
          },
          disposeResources: () => puffMat.dispose(),
        });
      }
    }
  }

  private spawnPolandApexVfx(pos: Vec3): void {
    // Black sputter smoke puff cluster at Poland Rocket apex
    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2 + Math.random() * 0.5;
      const puffMat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? '#222428' : '#3a3d42',
        roughness: 0.95,
        transparent: true,
        opacity: 0.82,
      });
      const puff = new THREE.Mesh(this.unitSphereGeo, puffMat);
      puff.name = 'poland-sputter';
      puff.position.set(
        pos.x + Math.cos(angle) * 0.4,
        pos.y + Math.random() * 0.4,
        pos.z + Math.sin(angle) * 0.4,
      );
      const vx = Math.cos(angle) * (1.2 + Math.random() * 1.5);
      const vy = 1.6 + Math.random() * 1.8;
      const vz = Math.sin(angle) * (1.2 + Math.random() * 1.5);
      const baseScale = 0.42 + Math.random() * 0.32;

      this.addTransient({
        object: puff,
        age: 0,
        lifetime: 0.85,
        step: (dt, p) => {
          puff.position.x += vx * dt;
          puff.position.y += vy * dt;
          puff.position.z += vz * dt;
          puff.scale.setScalar(baseScale * (1 + p * 1.3));
          puffMat.opacity = Math.max(0, 0.82 * (1 - p));
        },
        disposeResources: () => puffMat.dispose(),
      });
    }
  }

  private spawnSmgTraceVfx(from: Vec3, to: Vec3): void {
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(from.x, from.y, from.z),
      new THREE.Vector3(to.x, to.y, to.z),
    ]);
    const mat = new THREE.LineBasicMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 1.0,
    });
    const line = new THREE.Line(geo, mat);
    line.name = 'smg-trace';

    this.addTransient({
      object: line,
      age: 0,
      lifetime: 0.09,
      step: (_dt, p) => {
        mat.opacity = Math.max(0, 1 - p);
      },
      disposeResources: () => {
        geo.dispose();
        mat.dispose();
      },
    });
  }

  private spawnMeleeStrikeVfx(
    kind: 'uppercut' | 'poke' | 'battle_axe' | 'stomp',
    pos: Vec3,
    dir: Vec3,
  ): void {
    const dLen = Math.hypot(dir.x, dir.y, dir.z);
    const nx = dLen > 1e-4 ? dir.x / dLen : 0;
    const ny = dLen > 1e-4 ? dir.y / dLen : 0;
    const nz = dLen > 1e-4 ? dir.z / dLen : 1;

    if (kind === 'uppercut') {
      // Fiery orange-gold rising ring + burst sparks
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#ff9f1c',
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
      ring.name = 'uppercut-ring';
      ring.position.set(pos.x + nx * 0.6, pos.y + 0.3, pos.z + nz * 0.6);
      ring.rotation.x = -Math.PI / 2;
      ring.scale.setScalar(0.7);

      this.addTransient({
        object: ring,
        age: 0,
        lifetime: 0.36,
        step: (dt, p) => {
          ring.position.y += 8.5 * dt;
          ring.scale.setScalar(0.7 + p * 2.2);
          ringMat.opacity = Math.max(0, 0.95 * (1 - p));
        },
        disposeResources: () => ringMat.dispose(),
      });

      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const sparkMat = new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? '#ffe066' : '#f97316',
          transparent: true,
          opacity: 0.95,
        });
        const spark = new THREE.Mesh(this.sparkGeo, sparkMat);
        spark.name = 'uppercut-spark';
        spark.position.set(pos.x + nx * 0.5, pos.y + 0.4, pos.z + nz * 0.5);
        const vx = Math.cos(angle) * 4.0 + nx * 2.5;
        const vy = 7.5 + Math.random() * 4.0;
        const vz = Math.sin(angle) * 4.0 + nz * 2.5;

        this.addTransient({
          object: spark,
          age: 0,
          lifetime: 0.34,
          step: (dt, p) => {
            spark.position.x += vx * dt;
            spark.position.y += vy * dt;
            spark.position.z += vz * dt;
            spark.rotation.y += dt * 10;
            spark.scale.setScalar(Math.max(0.05, 1.1 * (1 - p)));
            sparkMat.opacity = Math.max(0, 0.95 * (1 - p));
          },
          disposeResources: () => sparkMat.dispose(),
        });
      }
      return;
    }

    if (kind === 'poke' || kind === 'stomp') {
      // Crisp white cartoon ring/pop: in front of a poke, flat on the head of a stomped ball
      const popMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(this.shockwaveRingGeo, popMat);
      ring.name = `${kind}-ring`;
      ring.position.set(pos.x + nx * 1.1, pos.y + 0.35 + ny * 1.1, pos.z + nz * 1.1);
      const yaw = Math.atan2(nx, nz);
      ring.rotation.set(0, yaw, 0);
      if (kind === 'stomp') {
        ring.position.set(pos.x, pos.y + UNIT_COLLISION_RADIUS, pos.z);
        ring.rotation.set(-Math.PI / 2, 0, 0);
      }
      ring.scale.setScalar(0.35);

      this.addTransient({
        object: ring,
        age: 0,
        lifetime: 0.2,
        step: (_dt, p) => {
          ring.scale.setScalar(0.35 + p * 1.25);
          popMat.opacity = Math.max(0, 0.95 * (1 - p));
        },
        disposeResources: () => popMat.dispose(),
      });
      return;
    }

    // 'battle_axe': crimson-silver cleave arc oriented along dir
    const cleaveGroup = new THREE.Group();
    cleaveGroup.name = 'battle-axe-cleave';
    const outerMat = new THREE.MeshBasicMaterial({
      color: '#dc2626',
      transparent: true,
      opacity: 0.95,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: '#e2e8f0',
      transparent: true,
      opacity: 0.9,
    });
    const outerArc = new THREE.Mesh(this.batArcGeo, outerMat);
    const innerArc = new THREE.Mesh(this.batArcGeo, innerMat);
    innerArc.scale.setScalar(0.84);
    cleaveGroup.add(outerArc, innerArc);

    cleaveGroup.position.set(pos.x + nx * 1.1, pos.y + 0.6 + ny * 0.5, pos.z + nz * 1.1);
    const yaw = Math.atan2(nx, nz);
    cleaveGroup.rotation.order = 'YXZ';
    cleaveGroup.rotation.set(0, yaw + Math.PI * 0.5, -Math.PI * 0.3);

    this.addTransient({
      object: cleaveGroup,
      age: 0,
      lifetime: 0.26,
      step: (dt, p) => {
        cleaveGroup.scale.setScalar(0.9 + p * 0.65);
        cleaveGroup.rotation.z -= dt * 7.5;
        const alpha = Math.max(0, 1 - p);
        outerMat.opacity = 0.95 * alpha;
        innerMat.opacity = 0.9 * alpha;
      },
      disposeResources: () => {
        outerMat.dispose();
        innerMat.dispose();
      },
    });
  }

  private spawnGasReleaseVfx(pos: Vec3, radius: number): void {
    const targetScale = Math.max(1.5, radius);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#84cc16',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'gas-release-ring';
    ring.position.set(pos.x, pos.y + 0.2, pos.z);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(0.6);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.55,
      step: (_dt, p) => {
        ring.scale.setScalar(0.6 + p * targetScale * 1.1);
        ringMat.opacity = Math.max(0, 0.85 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });
  }

  private spawnFireTickVfx(pos: Vec3): void {
    const sparkMat = new THREE.MeshBasicMaterial({
      color: '#ff9f1c',
      transparent: true,
      opacity: 0.95,
    });
    const spark = new THREE.Mesh(this.sparkGeo, sparkMat);
    spark.name = 'fire-tick-spark';
    spark.position.set(pos.x, pos.y + 0.7, pos.z);
    spark.scale.setScalar(0.95);

    this.addTransient({
      object: spark,
      age: 0,
      lifetime: 0.3,
      step: (dt, p) => {
        spark.position.y += 4.2 * dt;
        spark.rotation.y += dt * 10;
        spark.scale.setScalar(Math.max(0.05, 0.95 * (1 - p * 0.7)));
        sparkMat.opacity = Math.max(0, 0.95 * (1 - p));
      },
      disposeResources: () => sparkMat.dispose(),
    });
  }

  private spawnPoisonTickVfx(pos: Vec3): void {
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2 + Math.random() * 0.6;
      const bubbleMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#84cc16' : '#a3e635',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const bubble = new THREE.Mesh(this.unitSphereGeo, bubbleMat);
      bubble.name = 'poison-tick-bubble';
      bubble.position.set(
        pos.x + Math.cos(angle) * 0.55,
        pos.y + 0.9 + i * 0.25,
        pos.z + Math.sin(angle) * 0.55,
      );
      const baseScale = 0.2 + i * 0.05;
      bubble.scale.setScalar(baseScale);

      this.addTransient({
        object: bubble,
        age: 0,
        lifetime: 0.55,
        step: (dt, p) => {
          bubble.position.y += 2.6 * dt;
          bubble.position.x += Math.sin(p * 10 + i) * 0.4 * dt;
          bubble.scale.setScalar(baseScale * (1 + p * 0.45));
          bubbleMat.opacity = Math.max(0, 0.85 * (1 - p));
        },
        disposeResources: () => bubbleMat.dispose(),
      });
    }
  }

  private spawnStickyAttachVfx(pos: Vec3): void {
    const puffMat = new THREE.MeshBasicMaterial({
      color: '#dc2626',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const puff = new THREE.Mesh(this.unitSphereGeo, puffMat);
    puff.name = 'sticky-attach-puff';
    puff.position.set(pos.x, pos.y, pos.z);
    puff.scale.setScalar(0.32);

    this.addTransient({
      object: puff,
      age: 0,
      lifetime: 0.22,
      step: (_dt, p) => {
        puff.scale.setScalar(0.32 + p * 0.85);
        puffMat.opacity = Math.max(0, 0.9 * (1 - p));
      },
      disposeResources: () => puffMat.dispose(),
    });
  }

  private spawnCritterHopVfx(pos: Vec3): void {
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#e5e0d5',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'critter-hop-ring';
    ring.position.set(pos.x, pos.y - 0.55, pos.z);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(0.35);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.28,
      step: (_dt, p) => {
        ring.scale.setScalar(0.35 + p * 1.15);
        ringMat.opacity = Math.max(0, 0.72 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });
  }

  private spawnCritterWingDeployVfx(pos: Vec3): void {
    // Glowing gold wing-deploy ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffd166',
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'hussar-wing-ring';
    ring.position.set(pos.x, pos.y + 0.1, pos.z);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(0.5);

    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.48,
      step: (_dt, p) => {
        ring.scale.setScalar(0.5 + p * 3.8);
        ringMat.opacity = Math.max(0, 0.95 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    // Dramatic burst of white-and-gold feather particles
    const featherCount = 14;
    for (let i = 0; i < featherCount; i++) {
      const angle = (i / featherCount) * Math.PI * 2 + Math.random() * 0.35;
      const isGold = i % 3 === 0;
      const featherMat = new THREE.MeshBasicMaterial({
        color: isGold ? '#ffd166' : '#ffffff',
        transparent: true,
        opacity: 0.96,
      });
      const feather = new THREE.Mesh(this.critterFeatherGeo, featherMat);
      feather.name = 'hussar-feather';
      feather.position.set(pos.x, pos.y + 0.3, pos.z);
      feather.scale.setScalar(0.75 + Math.random() * 0.45);

      const speed = 3.2 + Math.random() * 4.2;
      const vx = Math.cos(angle) * speed;
      let vy = 3.5 + Math.random() * 4.5;
      const vz = Math.sin(angle) * speed;
      const spinX = (Math.random() - 0.5) * 10;
      const spinY = (Math.random() - 0.5) * 12;
      const spinZ = (Math.random() - 0.5) * 10;
      const life = 0.72 + Math.random() * 0.32;

      this.addTransient({
        object: feather,
        age: 0,
        lifetime: life,
        step: (dt, p) => {
          vy -= GRAVITY * 0.22 * dt;
          const drag = Math.max(0.25, 1 - p * 0.7);
          feather.position.x += vx * drag * dt;
          feather.position.y += vy * dt;
          feather.position.z += vz * drag * dt;
          feather.rotation.x += spinX * dt;
          feather.rotation.y += spinY * dt;
          feather.rotation.z += spinZ * dt;
          featherMat.opacity = Math.max(0, 0.96 * (1 - p * p));
        },
        disposeResources: () => featherMat.dispose(),
      });
    }
  }

  private spawnCritterLaunchVfx(pos: Vec3, kind: CritterKind): void {
    const color =
      kind === 'hussar'
        ? '#ffd166'
        : kind === 'falcon'
          ? '#f59e0b'
          : kind === 'bison'
            ? '#a68a64'
            : '#f8fafc';
    const puffMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    const puff = new THREE.Mesh(this.unitSphereGeo, puffMat);
    puff.name = 'critter-launch-puff';
    puff.position.set(pos.x, pos.y, pos.z);
    puff.scale.setScalar(0.45);

    this.addTransient({
      object: puff,
      age: 0,
      lifetime: 0.3,
      step: (dt, p) => {
        puff.position.y += 1.4 * dt;
        puff.scale.setScalar(0.45 + p * 1.35);
        puffMat.opacity = Math.max(0, 0.82 * (1 - p));
      },
      disposeResources: () => puffMat.dispose(),
    });
  }

  private spawnBridgePlacedVfx(pos: Vec3): void {
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#94a3b8',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'bridge-placed-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.25, pos.z);
    ring.scale.setScalar(0.8);
    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.42,
      step: (_dt, p) => {
        ring.scale.setScalar(0.8 + p * 4.2);
        ringMat.opacity = Math.max(0, 0.85 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const dustMat = new THREE.MeshBasicMaterial({
        color: '#cbd5e1',
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      });
      const dust = new THREE.Mesh(this.unitBoxGeo, dustMat);
      dust.name = 'bridge-placed-dust';
      dust.position.set(pos.x + Math.cos(ang) * 0.9, pos.y + 0.4, pos.z + Math.sin(ang) * 0.9);
      dust.scale.setScalar(0.32);
      const vx = Math.cos(ang) * 3.8;
      const vz = Math.sin(ang) * 3.8;
      this.addTransient({
        object: dust,
        age: 0,
        lifetime: 0.45,
        step: (dt, p) => {
          dust.position.x += vx * dt;
          dust.position.y += (2.4 - p * 3.6) * dt;
          dust.position.z += vz * dt;
          dust.scale.setScalar(0.32 * (1 - p * 0.6));
          dustMat.opacity = Math.max(0, 0.75 * (1 - p));
        },
        disposeResources: () => dustMat.dispose(),
      });
    }
  }

  private spawnChuteDeployedVfx(pos: Vec3): void {
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'chute-deployed-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 1.8, pos.z);
    ring.scale.setScalar(0.5);
    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.36,
      step: (dt, p) => {
        ring.position.y += 1.2 * dt;
        ring.scale.setScalar(0.5 + p * 2.4);
        ringMat.opacity = Math.max(0, 0.88 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });
  }

  private spawnBuffActivatedVfx(
    kind: 'freeze' | 'low_gravity' | 'double_damage' | 'radar' | 'shoes',
    pos: Vec3,
  ): void {
    const color =
      kind === 'freeze'
        ? '#a5f3fc'
        : kind === 'low_gravity'
          ? '#38bdf8'
          : kind === 'radar'
            ? '#4ade80'
            : '#facc15';
    const name =
      kind === 'freeze'
        ? 'buff-freeze-ring'
        : kind === 'low_gravity'
          ? 'buff-lowg-ring'
          : kind === 'radar'
            ? 'buff-radar-ring'
            : 'buff-overcharge-ring';

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = name;
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.15, pos.z);
    ring.scale.setScalar(0.6);
    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.52,
      step: (dt, p) => {
        if (kind === 'low_gravity') {
          ring.position.y += 3.2 * dt;
        }
        ring.scale.setScalar(0.6 + p * 3.4);
        ringMat.opacity = Math.max(0, 0.9 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    if (kind === 'double_damage') {
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const sparkMat = new THREE.MeshBasicMaterial({
          color: '#fde047',
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
        });
        const spark = new THREE.Mesh(this.sparkGeo, sparkMat);
        spark.name = 'buff-overcharge-spark';
        spark.position.set(pos.x + Math.cos(ang) * 0.7, pos.y + 0.4, pos.z + Math.sin(ang) * 0.7);
        const vx = Math.cos(ang) * 3.2;
        const vz = Math.sin(ang) * 3.2;
        this.addTransient({
          object: spark,
          age: 0,
          lifetime: 0.48,
          step: (dt, p) => {
            spark.position.x += vx * dt;
            spark.position.y += 3.8 * dt;
            spark.position.z += vz * dt;
            spark.scale.setScalar(1.1 - p * 0.7);
            sparkMat.opacity = Math.max(0, 0.92 * (1 - p));
          },
          disposeResources: () => sparkMat.dispose(),
        });
      }
    }
  }

  private spawnUnitThawedVfx(pos: Vec3): void {
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const shardMat = new THREE.MeshBasicMaterial({
        color: '#bae6fd',
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      });
      const shard = new THREE.Mesh(this.unitBoxGeo, shardMat);
      shard.name = 'unit-thawed-shard';
      shard.position.set(pos.x + Math.cos(ang) * 0.6, pos.y + 0.4, pos.z + Math.sin(ang) * 0.6);
      shard.scale.set(0.24, 0.36, 0.24);
      const vx = Math.cos(ang) * 4.2;
      const vz = Math.sin(ang) * 4.2;
      this.addTransient({
        object: shard,
        age: 0,
        lifetime: 0.45,
        step: (dt, p) => {
          shard.position.x += vx * dt;
          shard.position.y += (3.0 - p * 6.5) * dt;
          shard.position.z += vz * dt;
          shard.rotation.x += 5.5 * dt;
          shard.rotation.z += 4.0 * dt;
          shardMat.opacity = Math.max(0, 0.88 * (1 - p));
        },
        disposeResources: () => shardMat.dispose(),
      });
    }
  }

  private spawnDisasterWarningVfx(
    kind: 'obelisk' | 'orbital_laser' | 'bomb_500kg',
    pos: Vec3,
  ): void {
    const color = kind === 'obelisk' ? '#facc15' : kind === 'orbital_laser' ? '#38bdf8' : '#ef4444';
    const maxScale = kind === 'bomb_500kg' ? 10 : kind === 'obelisk' ? 7 : 4.5;
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'disaster-warning-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.2, pos.z);
    ring.scale.setScalar(1.2);
    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.65,
      step: (_dt, p) => {
        ring.scale.setScalar(1.2 + p * maxScale);
        ringMat.opacity = Math.max(0, 0.78 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });
  }

  private spawnObeliskSlamVfx(pos: Vec3): void {
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#fef08a',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'obelisk-slam-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.22, pos.z);
    ring.scale.setScalar(1.6);
    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.55,
      step: (_dt, p) => {
        ring.scale.setScalar(1.6 + p * 8.4);
        ringMat.opacity = Math.max(0, 0.92 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.random() * 0.3;
      const dustMat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? '#f5f5f4' : '#e7e5e4',
        roughness: 0.95,
        transparent: true,
        opacity: 0.78,
      });
      const puff = new THREE.Mesh(this.unitSphereGeo, dustMat);
      puff.name = 'obelisk-marble-dust';
      puff.position.set(pos.x + Math.cos(ang) * 1.4, pos.y + 0.4, pos.z + Math.sin(ang) * 1.4);
      const vx = Math.cos(ang) * (4.5 + Math.random() * 3.0);
      const vy = 2.6 + Math.random() * 2.4;
      const vz = Math.sin(ang) * (4.5 + Math.random() * 3.0);
      const baseScale = 0.65 + Math.random() * 0.4;
      puff.scale.setScalar(baseScale);
      this.addTransient({
        object: puff,
        age: 0,
        lifetime: 0.75,
        step: (dt, p) => {
          puff.position.x += vx * (1 - p * 0.6) * dt;
          puff.position.y += vy * dt;
          puff.position.z += vz * (1 - p * 0.6) * dt;
          puff.scale.setScalar(baseScale * (1 + p * 1.3));
          dustMat.opacity = Math.max(0, 0.78 * (1 - p));
        },
        disposeResources: () => dustMat.dispose(),
      });
    }
  }

  private spawnLaserTickVfx(pos: Vec3): void {
    const flashMat = new THREE.MeshBasicMaterial({
      color: '#a5f3fc',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const flash = new THREE.Mesh(this.unitSphereGeo, flashMat);
    flash.name = 'laser-tick-flash';
    flash.position.set(pos.x, pos.y + 0.3, pos.z);
    flash.scale.setScalar(1.2);
    this.addTransient({
      object: flash,
      age: 0,
      lifetime: 0.24,
      step: (_dt, p) => {
        flash.scale.setScalar(1.2 + p * 2.6);
        flashMat.opacity = Math.max(0, 0.92 * (1 - p));
      },
      disposeResources: () => flashMat.dispose(),
    });

    for (let i = 0; i < 5; i++) {
      const ang = (i / 5) * Math.PI * 2 + Math.random() * 0.5;
      const sparkMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#38bdf8' : '#e0f2fe',
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      const spark = new THREE.Mesh(this.sparkGeo, sparkMat);
      spark.name = 'laser-tick-spark';
      spark.position.set(pos.x + Math.cos(ang) * 0.8, pos.y + 0.3, pos.z + Math.sin(ang) * 0.8);
      const vx = Math.cos(ang) * (3.0 + Math.random() * 2.5);
      const vy = 5.0 + Math.random() * 4.5;
      const vz = Math.sin(ang) * (3.0 + Math.random() * 2.5);
      this.addTransient({
        object: spark,
        age: 0,
        lifetime: 0.36,
        step: (dt, p) => {
          spark.position.x += vx * dt;
          spark.position.y += vy * dt;
          spark.position.z += vz * dt;
          spark.scale.setScalar(1.1 - p * 0.7);
          sparkMat.opacity = Math.max(0, 0.95 * (1 - p));
        },
        disposeResources: () => sparkMat.dispose(),
      });
    }
  }

  private spawnBombEmbeddedVfx(pos: Vec3): void {
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.shockwaveRingGeo, ringMat);
    ring.name = 'bomb-embedded-ring';
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos.x, pos.y + 0.18, pos.z);
    ring.scale.setScalar(1.0);
    this.addTransient({
      object: ring,
      age: 0,
      lifetime: 0.5,
      step: (_dt, p) => {
        ring.scale.setScalar(1.0 + p * 6.5);
        ringMat.opacity = Math.max(0, 0.9 * (1 - p));
      },
      disposeResources: () => ringMat.dispose(),
    });

    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const dustMat = new THREE.MeshBasicMaterial({
        color: '#d6d3d1',
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      });
      const dust = new THREE.Mesh(this.unitSphereGeo, dustMat);
      dust.name = 'bomb-embedded-dust';
      dust.position.set(pos.x + Math.cos(ang) * 1.1, pos.y + 0.3, pos.z + Math.sin(ang) * 1.1);
      dust.scale.setScalar(0.5);
      const vx = Math.cos(ang) * 4.5;
      const vz = Math.sin(ang) * 4.5;
      this.addTransient({
        object: dust,
        age: 0,
        lifetime: 0.45,
        step: (dt, p) => {
          dust.position.x += vx * (1 - p * 0.5) * dt;
          dust.position.y += 1.8 * dt;
          dust.position.z += vz * (1 - p * 0.5) * dt;
          dust.scale.setScalar(0.5 + p * 0.8);
          dustMat.opacity = Math.max(0, 0.75 * (1 - p));
        },
        disposeResources: () => dustMat.dispose(),
      });
    }
  }

  private spawnMushroomCloudVfx(pos: Vec3, radius: number): void {
    const scale = Math.max(1.0, radius / 10.0);
    const cloudGroup = new THREE.Group();
    cloudGroup.name = 'mushroom-cloud';
    cloudGroup.position.set(pos.x, pos.y, pos.z);

    const stemMat = new THREE.MeshBasicMaterial({
      color: '#ff922b',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    const capMat = new THREE.MeshBasicMaterial({
      color: '#ffd43b',
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const crownMat = new THREE.MeshBasicMaterial({
      color: '#ff6b35',
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const groundRingMat = new THREE.MeshBasicMaterial({
      color: '#fff3bf',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const stem = new THREE.Mesh(this.unitCylinderGeo, stemMat);
    stem.name = 'mushroom-stem';
    stem.position.y = 2.0;
    stem.scale.set(1.6 * scale, 4.0 * scale, 1.6 * scale);

    const cap = new THREE.Mesh(this.mushroomCapTorusGeo, capMat);
    cap.name = 'mushroom-cap';
    cap.rotation.x = Math.PI / 2;
    cap.position.y = 4.2 * scale;
    cap.scale.setScalar(2.6 * scale);

    const crown = new THREE.Mesh(this.unitSphereGeo, crownMat);
    crown.name = 'mushroom-crown';
    crown.position.y = 5.4 * scale;
    crown.scale.set(3.2 * scale, 2.0 * scale, 3.2 * scale);

    const groundRing = new THREE.Mesh(this.shockwaveRingGeo, groundRingMat);
    groundRing.name = 'mushroom-shockwave';
    groundRing.rotation.x = -Math.PI / 2;
    groundRing.position.y = 0.25;
    groundRing.scale.setScalar(3.0 * scale);

    cloudGroup.add(stem, cap, crown, groundRing);

    this.addTransient({
      object: cloudGroup,
      age: 0,
      lifetime: 2.2,
      step: (_dt, p) => {
        const rise = Math.pow(p, 0.65);
        const stemHeight = (3.5 + rise * 14.5) * scale;
        const stemRadius = (1.5 + rise * 1.4) * scale;
        stem.scale.set(stemRadius, stemHeight, stemRadius);
        stem.position.y = stemHeight * 0.5;

        const capY = stemHeight * 0.92;
        cap.position.y = capY;
        const capScale = (2.6 + rise * 5.8) * scale;
        cap.scale.set(capScale, capScale, capScale * 0.82);

        crown.position.y = capY + 1.4 * scale * (1 + rise);
        crown.scale.set(capScale * 1.12, capScale * 0.62, capScale * 1.12);

        groundRing.scale.setScalar((3.0 + p * 17.0) * scale);

        const fade = p > 0.45 ? Math.max(0, (1 - p) / 0.55) : 1;
        stemMat.opacity = 0.85 * fade;
        capMat.opacity = 0.9 * fade;
        crownMat.opacity = 0.82 * fade;
        groundRingMat.opacity = Math.max(0, 0.85 * (1 - p));

        if (p < 0.25) {
          capMat.color.setHex(0xfff3bf);
          crownMat.color.setHex(0xffa94d);
          stemMat.color.setHex(0xff922b);
        } else if (p < 0.55) {
          capMat.color.setHex(0xf76707);
          crownMat.color.setHex(0xd9480f);
          stemMat.color.setHex(0x6b5b53);
        } else {
          capMat.color.setHex(0x495057);
          crownMat.color.setHex(0x343a40);
          stemMat.color.setHex(0x495057);
        }
      },
      disposeResources: () => {
        stemMat.dispose();
        capMat.dispose();
        crownMat.dispose();
        groundRingMat.dispose();
      },
    });
  }

  private spawnNukeFlashVfx(waterLevel: number): void {
    const nukeGroup = new THREE.Group();
    nukeGroup.name = 'nuke-flash';
    nukeGroup.position.set(this.boardCenterX, waterLevel, this.boardCenterZ);

    const domeMat = new THREE.MeshBasicMaterial({
      color: '#a3e635',
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mistMat = new THREE.MeshBasicMaterial({
      color: '#facc15',
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const dome = new THREE.Mesh(this.nukeDomeGeo, domeMat);
    dome.name = 'nuke-dome';
    dome.scale.setScalar(22);

    const mistRing = new THREE.Mesh(this.shockwaveRingGeo, mistMat);
    mistRing.name = 'nuke-mist-ring';
    mistRing.rotation.x = -Math.PI / 2;
    mistRing.position.y = 0.3;
    mistRing.scale.setScalar(18);

    nukeGroup.add(dome, mistRing);

    this.addTransient({
      object: nukeGroup,
      age: 0,
      lifetime: 1.4,
      step: (dt, p) => {
        dome.scale.setScalar(22 + p * 74);
        mistRing.position.y += 4.5 * dt;
        mistRing.scale.setScalar(18 + p * 68);
        domeMat.opacity = Math.max(0, 0.26 * (1 - p));
        mistMat.opacity = Math.max(0, 0.34 * (1 - p));
      },
      disposeResources: () => {
        domeMat.dispose();
        mistMat.dispose();
      },
    });
  }

  update(dt: number): void {
    // Hazard particles emit on this dt (clamped), so a pause (dt 0) emits nothing
    this.fireSpawnDt = dt > 0 ? Math.min(0.1, dt) : 0;
    if (this.disposed || dt <= 0) return;
    this.elapsedTime += dt;
    this.particles.update(dt);

    if (this.homingBeaconGroup.visible) {
      const pulse = 1.0 + Math.sin(this.elapsedTime * 6.5) * 0.14;
      this.homingBeaconRing.scale.setScalar(pulse);
    }
    if (this.teleportPreviewGroup.visible) {
      const shimmer = 0.92 + Math.sin(this.elapsedTime * 7.5) * 0.1;
      this.teleportBeam.scale.set(shimmer, 1.0, shimmer);
    }
    if (this.superStrikePreviewGroup.visible) {
      const pulse = 1.0 + Math.sin(this.elapsedTime * 7.0) * 0.2;
      this.superPreviewBeacon.scale.setScalar(pulse);
      this.superPreviewBeacon.rotation.y = this.elapsedTime * 2.5;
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
    for (const visual of this.projectileVisuals.values()) {
      this.projectileGroup.remove(visual.group);
    }
    this.projectileVisuals.clear();

    for (const visual of this.mineVisuals.values()) {
      this.mineGroup.remove(visual.group);
      visual.ledMat.dispose();
    }
    this.mineVisuals.clear();

    for (const visual of this.crateVisuals.values()) {
      this.crateGroup.remove(visual.group);
    }
    this.crateVisuals.clear();

    for (const mesh of this.critterMeshes.values()) {
      this.critterGroup.remove(mesh);
    }
    this.critterMeshes.clear();

    for (const visual of this.disasterVisuals.values()) {
      this.disposeDisasterVisual(visual);
    }
    this.disasterVisuals.clear();

    for (const fx of this.transientEffects) {
      this.removeTransient(fx);
    }
    this.transientEffects.length = 0;

    this.fireSpawnDt = 0;
    this.particles.clear();
    for (const entry of this.gasCloudPool) {
      entry.group.visible = false;
    }

    this.aimGroup.visible = false;
    this.airstrikePreviewGroup.visible = false;
    this.homingBeaconGroup.visible = false;
    this.teleportPreviewGroup.visible = false;
    this.bridgePreviewGroup.visible = false;
    this.parachuteGroup.visible = false;
    this.ropeGroup.visible = false;
    this.ropeRing.visible = false;
    this.superStrikePreviewGroup.visible = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;

    for (const resource of this.sharedDisposables) {
      resource.dispose();
    }
    this.sharedDisposables.length = 0;
    this.particles.dispose();
  }
}
