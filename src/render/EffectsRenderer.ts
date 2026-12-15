import * as THREE from 'three';
import type { MatchEngine } from '../sim/game/MatchEngine';
import {
  INITIAL_WATER_LEVEL,
  type CrateState,
  type MineState,
  type ProjectileState,
  type SimEvent,
  type Vec3,
} from '../sim/game/Types';
import { WEAPONS } from '../sim/game/Weapons';
import { GRAVITY } from '../sim/physics/PhysicsStepper';
import { raycastVoxels } from '../sim/physics/VoxelRaycast';
import type { VoxelGrid } from '../sim/voxel/VoxelGrid';

const AIRSTRIKE_BOMB_COUNT = 5;
const AIRSTRIKE_SPACING = 3.8;

const AIM_DOT_COUNT = 6;
const AIM_PREVIEW_DURATION = 0.7;

const MAX_RUBBLE_PER_BLAST = 18;
const MAX_TRANSIENT_EFFECTS = 220;
const SPLASH_DROPLET_COUNT = 10;

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const DOWN_AXIS = new THREE.Vector3(0, -1, 0);

interface ProjectileVisual {
  group: THREE.Group;
  weaponId: ProjectileState['weaponId'];
  isBomblet: boolean;
  thruster?: THREE.Mesh;
  spark?: THREE.Mesh;
  halo?: THREE.Mesh;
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
  private readonly aimGroup: THREE.Group;
  private readonly aimArrowGroup: THREE.Group;
  private readonly aimDotsGroup: THREE.Group;
  private readonly aimDots: THREE.Mesh[] = [];
  private readonly airstrikePreviewGroup: THREE.Group;
  private readonly airstrikeRing: THREE.Mesh;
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

  private readonly projectileVisuals = new Map<string, ProjectileVisual>();
  private readonly mineVisuals = new Map<string, MineVisual>();
  private readonly crateVisuals = new Map<string, CrateVisual>();
  private readonly transientEffects: TransientEffect[] = [];

  private readonly sharedDisposables: Array<{ dispose(): void }> = [];

  // Shared geometries
  private readonly unitSphereGeo: THREE.SphereGeometry;
  private readonly unitBoxGeo: THREE.BoxGeometry;
  private readonly shockwaveRingGeo: THREE.RingGeometry;
  private readonly batArcGeo: THREE.TorusGeometry;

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
    this.vfxGroup = new THREE.Group();
    this.vfxGroup.name = 'transient-vfx';

    this.group.add(this.projectileGroup, this.mineGroup, this.crateGroup, this.vfxGroup);

    // Shared VFX base geometries & materials
    this.unitSphereGeo = this.track(new THREE.SphereGeometry(1, 12, 10));
    this.unitBoxGeo = this.track(new THREE.BoxGeometry(1, 1, 1));
    this.shockwaveRingGeo = this.track(new THREE.RingGeometry(0.72, 1.0, 28));
    this.batArcGeo = this.track(new THREE.TorusGeometry(1.4, 0.16, 8, 18, Math.PI * 0.72));

    this.matRubbleDark = this.track(
      new THREE.MeshStandardMaterial({ color: '#3b3532', roughness: 0.92, metalness: 0.04 }),
    );
    this.matRubbleBrown = this.track(
      new THREE.MeshStandardMaterial({ color: '#5c4738', roughness: 0.9, metalness: 0.04 }),
    );
    this.matDroplet = this.track(new THREE.MeshBasicMaterial({ color: '#a8f0ff' }));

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

    this.aimGroup.add(this.aimArrowGroup, this.aimDotsGroup);
    this.group.add(this.aimGroup);

    // Airstrike Surface Preview
    this.airstrikePreviewGroup = new THREE.Group();
    this.airstrikePreviewGroup.name = 'airstrike-preview';
    this.airstrikePreviewGroup.visible = false;

    const previewRingGeo = this.track(new THREE.RingGeometry(2.1, 2.65, 32));
    const previewRingMat = this.track(
      new THREE.MeshBasicMaterial({
        color: '#ff2e2e',
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.airstrikeRing = new THREE.Mesh(previewRingGeo, previewRingMat);
    this.airstrikeRing.rotation.x = -Math.PI / 2;
    this.airstrikePreviewGroup.add(this.airstrikeRing);

    this.airstrikeMarkersGroup = new THREE.Group();
    this.airstrikeMarkersGroup.name = 'airstrike-markers';

    const dropDotGeo = this.track(new THREE.SphereGeometry(0.42, 10, 8));
    const dropDiscGeo = this.track(new THREE.RingGeometry(0.48, 0.82, 20));
    const dropDotMat = this.track(new THREE.MeshBasicMaterial({ color: '#ff4d4d' }));
    const dropDiscMat = this.track(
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
      const orb = new THREE.Mesh(dropDotGeo, dropDotMat);
      orb.position.y = 0.28;
      const disc = new THREE.Mesh(dropDiscGeo, dropDiscMat);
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
  }

  private track<T extends { dispose(): void }>(resource: T): T {
    this.sharedDisposables.push(resource);
    return resource;
  }

  syncEntities(
    engine: MatchEngine,
    time: number,
    fpsActive = false,
    viewerTeamIndex: number | null = null,
  ): void {
    if (this.disposed) return;
    this.syncProjectiles(engine, time, viewerTeamIndex);
    this.syncMines(engine, time, viewerTeamIndex);
    this.syncCrates(engine, time, viewerTeamIndex);
    this.syncAimIndicator(engine, time, fpsActive, viewerTeamIndex);
  }

  private syncProjectiles(
    engine: MatchEngine,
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
        visual.isBomblet !== Boolean(proj.isBomblet)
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

      if (
        proj.weaponId === 'bazooka' ||
        proj.weaponId === 'homing' ||
        proj.weaponId === 'mortar' ||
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
      } else if (proj.weaponId === 'airstrike') {
        const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
        if (speed > 1e-4) {
          this.tmpDir.set(proj.vel.x / speed, proj.vel.y / speed, proj.vel.z / speed);
        } else {
          this.tmpDir.copy(DOWN_AXIS);
        }
        // Bomb nose points along -Y in local space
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
    const visual: ProjectileVisual = { group, weaponId: proj.weaponId, isBomblet };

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

      default: {
        const fallback = new THREE.Mesh(this.grenadeBodyGeo, this.matRed);
        group.add(fallback);
        break;
      }
    }

    return visual;
  }

  private syncMines(engine: MatchEngine, time: number, viewerTeamIndex: number | null): void {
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

  private syncCrates(engine: MatchEngine, time: number, viewerTeamIndex: number | null): void {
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
    engine: MatchEngine,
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
      active !== null &&
      active.alive &&
      activeVisible &&
      engine.selectedWeapon !== 'airstrike' &&
      engine.selectedWeapon !== 'teleport';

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
    const isHitscanAim =
      engine.selectedWeapon === 'shotgun' || engine.selectedWeapon === 'sniper';
    const showDots = fpsActive ? weapon.chargeable : weapon.chargeable || isHitscanAim;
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

  setAirstrikePreview(
    visible: boolean,
    target: Vec3 | null,
    sweepYaw: number,
    grid: VoxelGrid,
    waterLevel = INITIAL_WATER_LEVEL,
  ): void {
    if (this.disposed) return;
    if (!visible || !target) {
      this.airstrikePreviewGroup.visible = false;
      return;
    }

    this.airstrikePreviewGroup.visible = true;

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
          break;
        case 'SPLASH':
          this.spawnSplashVfx(event.pos);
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
          this.spawnDamagePopupVfx(event.pos, event.damage);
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

  private spawnSplashVfx(pos: Vec3): void {
    // 10 cyan-white water droplets arcing upward
    for (let i = 0; i < SPLASH_DROPLET_COUNT; i++) {
      const angle = (i / SPLASH_DROPLET_COUNT) * Math.PI * 2 + Math.random() * 0.4;
      const droplet = new THREE.Mesh(this.unitSphereGeo, this.matDroplet);
      droplet.name = 'splash-droplet';
      droplet.position.set(pos.x, pos.y + 0.2, pos.z);

      const horiz = 2.6 + Math.random() * 4.2;
      const vx = Math.cos(angle) * horiz;
      let vy = 8.5 + Math.random() * 6.5;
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
        ripple.scale.setScalar(0.6 + p * 3.4);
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

  private spawnDamagePopupVfx(pos: Vec3, damage: number): void {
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
    ctx.fillStyle = '#ff3b30';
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

  update(dt: number): void {
    if (this.disposed || dt <= 0) return;
    this.elapsedTime += dt;

    if (this.homingBeaconGroup.visible) {
      const pulse = 1.0 + Math.sin(this.elapsedTime * 6.5) * 0.14;
      this.homingBeaconRing.scale.setScalar(pulse);
    }
    if (this.teleportPreviewGroup.visible) {
      const shimmer = 0.92 + Math.sin(this.elapsedTime * 7.5) * 0.1;
      this.teleportBeam.scale.set(shimmer, 1.0, shimmer);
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

    for (const fx of this.transientEffects) {
      this.removeTransient(fx);
    }
    this.transientEffects.length = 0;

    this.aimGroup.visible = false;
    this.airstrikePreviewGroup.visible = false;
    this.homingBeaconGroup.visible = false;
    this.teleportPreviewGroup.visible = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;

    for (const resource of this.sharedDisposables) {
      resource.dispose();
    }
    this.sharedDisposables.length = 0;
  }
}
