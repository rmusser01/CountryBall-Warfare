import * as THREE from 'three';
import { getNationDef } from '../sim/game/Roster';
import {
  AccessoryId,
  EyeState,
  NationShape,
  ShoeId,
  UnitState,
} from '../sim/game/Types';
import {
  getBoxFlagMaterials,
  getFlatFlagTexture,
  getSphereFlagTexture,
  getToonGradientMap,
} from './FlagCanvas';
import type { SkinId } from '../sim/game/Skins';

const SHOE_COLORS: Record<ShoeId, number> = {
  running_shoes: 0xe63946,
  ice_shoes: 0xa8dcf0,
  water_shoes: 0xffd23f,
  climbing_shoes: 0x8a5a2b,
  scuba: 0x1d9a8a,
};

/** Model-space ball radius: the mesh is built at nation size and the root scales it for matches. */
export const BALL_MODEL_RADIUS = 1.2;
/** Seconds one backflip turn takes. */
const BACKFLIP_SECONDS = 0.9;

interface FadeMaterialEntry {
  material: THREE.Material;
  baseOpacity: number;
  baseTransparent: boolean;
  baseDepthWrite: boolean;
}

interface EyeRig {
  leftGroup: THREE.Group;
  rightGroup: THREE.Group;
  leftNormal: THREE.Group;
  rightNormal: THREE.Group;
  leftDead: THREE.Group;
  rightDead: THREE.Group;
  leftBrow: THREE.Mesh;
  rightBrow: THREE.Mesh;
  leftBasePos: THREE.Vector3;
  rightBasePos: THREE.Vector3;
  isPinprick: boolean;
  isUsa: boolean;
}

// Not core/math clamp: hi < lo gives lo, and zeros can differ in sign.
function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// Not core/math wrapAngle: -π stays -π, NaN stays NaN, the rounding differs and ±Infinity never returns.
function wrapAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function hashUnitPhase(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return (Math.abs(h) % 1000) / 1000;
}

/**
 * Remap one coordinate of a 5-segment BoxGeometry [-half, +half] so inner vertices align
 * cleanly at ±(half - chamfer), leaving a flat center face and 2-step rounded bevel rim.
 */
function remapBevelAxis(coord: number, half: number, chamfer: number): number {
  const inner = Math.max(0.01, half - chamfer);
  const absC = Math.abs(coord);
  const sign = coord < 0 ? -1 : 1;
  const ratio = absC / half; // 5-segment BoxGeometry stops: 0.2, 0.6, 1.0

  if (ratio > 0.9) {
    return sign * half;
  }
  if (ratio > 0.45) {
    return sign * (inner + chamfer * 0.55);
  }
  return sign * inner;
}

/**
 * Build a watertight beveled box with 6 material groups matching Three.js BoxGeometry
 * (`[+X, -X, +Y, -Y, +Z, -Z]`), linear face UVs, and continuous smooth bevel normals.
 */
export function createBeveledBoxGeometry(
  width: number,
  height: number,
  depth: number,
  chamfer = 0.1,
): THREE.BufferGeometry {
  const geom = new THREE.BoxGeometry(width, height, depth, 5, 5, 5);
  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const norm = geom.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geom.getAttribute('uv') as THREE.BufferAttribute;

  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;
  const c = Math.min(chamfer, hx * 0.45, hy * 0.45, hz * 0.45);
  const ix = hx - c;
  const iy = hy - c;
  const iz = hz - c;

  for (let i = 0; i < pos.count; i++) {
    const ox = pos.getX(i);
    const oy = pos.getY(i);
    const oz = pos.getZ(i);

    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);

    // Move interior grid stops to ±(half - chamfer) so flat faces stay flat and UVs stay linear
    const rx = Math.abs(nx) > 0.5 ? ox : remapBevelAxis(ox, hx, c);
    const ry = Math.abs(ny) > 0.5 ? oy : remapBevelAxis(oy, hy, c);
    const rz = Math.abs(nz) > 0.5 ? oz : remapBevelAxis(oz, hz, c);

    // Update UVs linearly from remapped coordinates prior to spherical corner rounding
    if (nx > 0.5) {
      uv.setXY(i, (hz - rz) / depth, (ry + hy) / height);
    } else if (nx < -0.5) {
      uv.setXY(i, (rz + hz) / depth, (ry + hy) / height);
    } else if (ny > 0.5) {
      uv.setXY(i, (rx + hx) / width, (hz - rz) / depth);
    } else if (ny < -0.5) {
      uv.setXY(i, (rx + hx) / width, (rz + hz) / depth);
    } else if (nz > 0.5) {
      uv.setXY(i, (rx + hx) / width, (ry + hy) / height);
    } else if (nz < -0.5) {
      uv.setXY(i, (hx - rx) / width, (ry + hy) / height);
    }

    // Minkowski projection onto inner core box + radius c sphere:
    // watertight across all adjacent faces with exact analytical smooth normals.
    const cx = clamp(rx, -ix, ix);
    const cy = clamp(ry, -iy, iy);
    const cz = clamp(rz, -iz, iz);
    const dx = rx - cx;
    const dy = ry - cy;
    const dz = rz - cz;
    const len = Math.hypot(dx, dy, dz);

    if (len > 1e-6) {
      const inv = 1 / len;
      const sx = dx * inv;
      const sy = dy * inv;
      const sz = dz * inv;
      pos.setXYZ(i, cx + sx * c, cy + sy * c, cz + sz * c);
      norm.setXYZ(i, sx, sy, sz);
    } else {
      pos.setXYZ(i, rx, ry, rz);
    }
  }

  pos.needsUpdate = true;
  norm.needsUpdate = true;
  uv.needsUpdate = true;
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Create a smooth-normal extruded ink outline mesh (BackSide black) with ZERO split corners
 * by grouping coincident vertices by rounded position and averaging angle-weighted face normals.
 */
export function createSmoothOutlineMesh(
  sourceGeom: THREE.BufferGeometry,
  thickness = 0.08,
  material?: THREE.MeshBasicMaterial,
): THREE.Mesh {
  const geom = sourceGeom.clone();
  geom.clearGroups();

  const pos = geom.getAttribute('position') as THREE.BufferAttribute;
  const index = geom.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);

  const keyFor = (vertexIndex: number): string => {
    const x = Math.round(pos.getX(vertexIndex) * 1000);
    const y = Math.round(pos.getY(vertexIndex) * 1000);
    const z = Math.round(pos.getZ(vertexIndex) * 1000);
    return `${x},${y},${z}`;
  };

  const normalMap = new Map<string, THREE.Vector3>();
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const e3 = new THREE.Vector3();
  const faceNormal = new THREE.Vector3();

  const accumulate = (key: string, normal: THREE.Vector3, weight: number): void => {
    let acc = normalMap.get(key);
    if (!acc) {
      acc = new THREE.Vector3();
      normalMap.set(key, acc);
    }
    acc.addScaledVector(normal, weight);
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    vA.fromBufferAttribute(pos, i0);
    vB.fromBufferAttribute(pos, i1);
    vC.fromBufferAttribute(pos, i2);

    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    faceNormal.crossVectors(e1, e2);
    const areaLen = faceNormal.length();
    if (areaLen < 1e-10) continue;
    faceNormal.multiplyScalar(1 / areaLen);

    // Interior triangle angles weight each face contribution accurately regardless of tessellation
    const nAB = e1.clone().normalize();
    const nAC = e2.clone().normalize();
    const nBC = e3.subVectors(vC, vB).normalize();

    const angleA = Math.acos(clamp(nAB.dot(nAC), -1, 1));
    const angleB = Math.acos(clamp(-nAB.dot(nBC), -1, 1));
    const angleC = Math.max(0.001, Math.PI - angleA - angleB);

    accumulate(keyFor(i0), faceNormal, angleA);
    accumulate(keyFor(i1), faceNormal, angleB);
    accumulate(keyFor(i2), faceNormal, angleC);
  }

  for (const acc of normalMap.values()) {
    if (acc.lengthSq() > 1e-12) {
      acc.normalize();
    }
  }

  for (let i = 0; i < pos.count; i++) {
    const smooth = normalMap.get(keyFor(i));
    if (!smooth) continue;
    pos.setXYZ(
      i,
      pos.getX(i) + smooth.x * thickness,
      pos.getY(i) + smooth.y * thickness,
      pos.getZ(i) + smooth.z * thickness,
    );
  }

  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingSphere();

  const outlineMat =
    material ??
    new THREE.MeshBasicMaterial({
      color: 0x111111,
      side: THREE.BackSide,
    });

  const mesh = new THREE.Mesh(geom, outlineMat);
  mesh.name = 'ink-outline';
  return mesh;
}

/**
 * Renders one of the canon `/r/polandball` characters with procedural MS-Paint flag textures,
 * beveled smooth-normal ink outlines, expressive white-only eyes, signature accessories,
 * squash-and-stretch wobble locomotion, team ground ring, and floating active diamond indicator.
 */
export class CountryballMesh {
  readonly root: THREE.Group;

  private readonly nationId: string;
  private readonly scale: number;
  private readonly shape: NationShape;
  private readonly bodyGroup: THREE.Group;
  private readonly shoes = new THREE.Group();
  private readonly snorkel = new THREE.Group();
  private readonly tank = new THREE.Group();
  private readonly spikes = new THREE.Group();
  private shoeMat!: THREE.MeshToonMaterial;
  private readonly eyeRig: EyeRig;
  private readonly groundRing: THREE.Mesh;
  private readonly groundRingMat: THREE.MeshBasicMaterial;
  private readonly activeIndicator: THREE.Group;
  private readonly indicatorBaseY: number;
  private indicatorLift = 0;
  private readonly poisonIndicator: THREE.Group;
  private readonly poisonIndicatorBaseY: number;
  private readonly iceShell: THREE.Group;
  private readonly overchargeAura: THREE.Mesh;
  private readonly lowgAura: THREE.Mesh;

  private hypercubeAura: THREE.Group | null = null;
  private sunglassesGroup: THREE.Group | null = null;
  private sunglassesBaseY = 0;
  private headbandTails: THREE.Group | null = null;

  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly fadeMaterials: FadeMaterialEntry[] = [];
  private readonly bodyEmissiveMaterials: THREE.MeshToonMaterial[] = [];

  private hasSyncedOnce = false;
  /** When the running backflip started; 'next' until a sync gives it a time. */
  private flipStart: number | 'next' | null = null;
  private currentYaw = 0;
  private lastOpacity = 1;
  private isPoisonTinted = false;
  private disposed = false;

  /** `scale` shrinks the whole model (match balls use BALL_SCALE; setup previews stay 1). */
  constructor(nationId: string, teamColor: string, scale = 1, skin: SkinId = 'classic') {
    const nation = getNationDef(nationId);
    this.nationId = nation.id;
    this.shape = nation.shape;
    this.scale = scale;

    this.root = new THREE.Group();
    this.root.name = `countryball-${nation.id}`;
    this.root.scale.setScalar(scale);

    // Pivot bodyGroup at feet level (y = -BALL_MODEL_RADIUS) so squash-and-stretch stays grounded
    this.bodyGroup = new THREE.Group();
    this.bodyGroup.name = 'body-group';
    this.bodyGroup.position.y = -BALL_MODEL_RADIUS;
    this.bodyGroup.rotation.order = 'YXZ';
    this.root.add(this.bodyGroup);

    // Build canon geometry + ink outline + Nepal teeth / Israel hypercube
    const { topY, ringRadius } = this.buildBody(nation.id, nation.shape, skin);

    // Build authentic /r/polandball white-only eyes
    this.eyeRig = this.buildEyes(nation.id, nation.shape);

    // Build nation signature accessory
    if (nation.accessory !== 'none') {
      this.buildAccessory(nation.accessory, nation.shape);
    }
    this.buildShoes();

    // Build grounded team-colored ring
    const ringGeo = this.trackGeometry(new THREE.TorusGeometry(ringRadius, 0.11, 8, 32));
    ringGeo.rotateX(Math.PI * 0.5);
    ringGeo.scale(1, 0.35, 1);
    this.groundRingMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(teamColor),
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      }),
      false,
    );
    this.groundRing = new THREE.Mesh(ringGeo, this.groundRingMat);
    this.groundRing.name = 'team-ground-ring';
    this.groundRing.position.y = -BALL_MODEL_RADIUS + 0.06;
    this.root.add(this.groundRing);

    // Build floating red active diamond indicator cleanly above the unit nameplate sprite
    // (the 2.85 clearance is world units, so it is divided by the root scale)
    this.activeIndicator = this.buildActiveIndicator();
    this.indicatorBaseY =
      -BALL_MODEL_RADIUS + Math.max(topY, nation.capsuleHeight) + 2.85 / scale;
    this.activeIndicator.position.y = this.indicatorBaseY;
    this.activeIndicator.visible = false;
    this.root.add(this.activeIndicator);

    // Build disposable toxic halo/bubble ring shown when unit is poisoned
    this.poisonIndicator = this.buildPoisonIndicator(ringRadius);
    this.poisonIndicatorBaseY = -BALL_MODEL_RADIUS + topY + 0.35;
    this.poisonIndicator.position.y = this.poisonIndicatorBaseY;
    this.poisonIndicator.visible = false;
    this.root.add(this.poisonIndicator);

    // Build Permafrost Shell crystalline ice cube + frost edges (disposed in dispose())
    this.iceShell = new THREE.Group();
    this.iceShell.name = 'ice-shell';
    const iceBoxGeo = this.trackGeometry(new THREE.BoxGeometry(2.65, 2.65, 2.65));
    const iceMat = this.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: '#a5f3fc',
        transparent: true,
        opacity: 0.42,
        roughness: 0.15,
        depthWrite: false,
      }),
    );
    const iceCube = new THREE.Mesh(iceBoxGeo, iceMat);
    const iceEdgesGeo = this.trackGeometry(new THREE.EdgesGeometry(iceBoxGeo));
    const iceEdgesMat = this.trackMaterial(
      new THREE.LineBasicMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    );
    const iceEdges = new THREE.LineSegments(iceEdgesGeo, iceEdgesMat);
    this.iceShell.add(iceCube, iceEdges);
    this.iceShell.visible = false;
    this.root.add(this.iceShell);

    // Build Overcharge golden halo ring
    const overchargeGeo = this.trackGeometry(new THREE.TorusGeometry(1.45, 0.1, 8, 24));
    overchargeGeo.rotateX(Math.PI * 0.5);
    const overchargeMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: '#facc15',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    );
    this.overchargeAura = new THREE.Mesh(overchargeGeo, overchargeMat);
    this.overchargeAura.name = 'overcharge-aura';
    this.overchargeAura.visible = false;
    this.root.add(this.overchargeAura);

    // Build Lunar Boots cyan under-ring
    const lowgGeo = this.trackGeometry(new THREE.TorusGeometry(1.3, 0.08, 8, 24));
    lowgGeo.rotateX(Math.PI * 0.5);
    const lowgMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      }),
    );
    this.lowgAura = new THREE.Mesh(lowgGeo, lowgMat);
    this.lowgAura.name = 'lowg-aura';
    this.lowgAura.position.y = -0.95;
    this.lowgAura.visible = false;
    this.root.add(this.lowgAura);
  }

  private trackGeometry<T extends THREE.BufferGeometry>(geom: T): T {
    this.ownedGeometries.push(geom);
    return geom;
  }

  private trackMaterial<T extends THREE.Material>(mat: T, fadeable = true): T {
    this.ownedMaterials.push(mat);
    if (fadeable) {
      this.fadeMaterials.push({
        material: mat,
        baseOpacity: mat.opacity,
        baseTransparent: mat.transparent,
        baseDepthWrite: mat.depthWrite,
      });
    }
    return mat;
  }

  private createInkOutline(geom: THREE.BufferGeometry, thickness = 0.08): THREE.Mesh {
    const mat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x111111,
        side: THREE.BackSide,
      }),
    );
    const mesh = createSmoothOutlineMesh(geom, thickness, mat);
    this.trackGeometry(mesh.geometry);
    return mesh;
  }

  private buildBody(nationId: string, shape: NationShape, skin: SkinId): { topY: number; ringRadius: number } {
    const gradientMap = getToonGradientMap();

    switch (shape) {
      case 'sphere': {
        // Sphere rotated -PI/2 around Y so equirectangular center (u=0.5) faces +Z front!
        const geom = this.trackGeometry(new THREE.SphereGeometry(1.2, 24, 18));
        geom.rotateY(-Math.PI * 0.5);
        geom.scale(1.04, 0.96, 1.04);
        geom.computeVertexNormals();

        const tex = getSphereFlagTexture(nationId, skin);
        const mat = this.trackMaterial(
          new THREE.MeshToonMaterial({
            map: tex,
            gradientMap,
          }),
        );
        this.bodyEmissiveMaterials.push(mat);

        const bodyMesh = new THREE.Mesh(geom, mat);
        bodyMesh.name = 'countryball-body';
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        bodyMesh.position.y = 1.16;

        const outline = this.createInkOutline(geom, 0.08);
        bodyMesh.add(outline);
        this.bodyGroup.add(bodyMesh);

        return { topY: 2.34, ringRadius: 1.45 };
      }

      case 'cube': {
        // Israel: 1.9 × 1.9 × 1.9 beveled cube + translucent cyan counter-rotating wireframe hypercube (2.35)
        const geom = this.trackGeometry(createBeveledBoxGeometry(1.9, 1.9, 1.9, 0.1));
        const sharedMats = getBoxFlagMaterials(nationId, skin);
        // Clone per-instance materials (sharing cached CanvasTextures!) so opacity fading is per-unit
        const mats = sharedMats.map((m) => this.trackMaterial(m.clone()));
        this.bodyEmissiveMaterials.push(...mats);

        const bodyMesh = new THREE.Mesh(geom, mats);
        bodyMesh.name = 'countryball-body';
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        bodyMesh.position.y = 1.02;

        const outline = this.createInkOutline(geom, 0.08);
        bodyMesh.add(outline);
        this.bodyGroup.add(bodyMesh);

        // Translucent cyan wireframe outer hypercube aura (2.35 × 2.35 × 2.35)
        const auraGroup = new THREE.Group();
        auraGroup.name = 'israel-hypercube-aura';
        auraGroup.position.y = 1.02;

        const outerBox = new THREE.BoxGeometry(2.35, 2.35, 2.35);
        const edgesGeo = this.trackGeometry(new THREE.EdgesGeometry(outerBox));
        outerBox.dispose();

        const wireMat = this.trackMaterial(
          new THREE.LineBasicMaterial({
            color: 0x38e8ff,
            transparent: true,
            opacity: 0.72,
            depthWrite: false,
          }),
        );
        const wireCube = new THREE.LineSegments(edgesGeo, wireMat);
        auraGroup.add(wireCube);

        // Subtle translucent cyan glass volume
        const glassGeo = this.trackGeometry(new THREE.BoxGeometry(2.35, 2.35, 2.35));
        const glassMat = this.trackMaterial(
          new THREE.MeshBasicMaterial({
            color: 0x38e8ff,
            transparent: true,
            opacity: 0.1,
            depthWrite: false,
          }),
        );
        auraGroup.add(new THREE.Mesh(glassGeo, glassMat));

        this.bodyGroup.add(auraGroup);
        this.hypercubeAura = auraGroup;

        return { topY: 2.32, ringRadius: 1.55 };
      }

      case 'brick': {
        // Kazakhstan: wide 2.8 × 1.55 × 1.35 beveled brick
        const geom = this.trackGeometry(createBeveledBoxGeometry(2.8, 1.55, 1.35, 0.1));
        const sharedMats = getBoxFlagMaterials(nationId, skin);
        const mats = sharedMats.map((m) => this.trackMaterial(m.clone()));
        this.bodyEmissiveMaterials.push(...mats);

        const bodyMesh = new THREE.Mesh(geom, mats);
        bodyMesh.name = 'countryball-body';
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        bodyMesh.position.y = 0.84;

        const outline = this.createInkOutline(geom, 0.08);
        bodyMesh.add(outline);
        this.bodyGroup.add(bodyMesh);

        return { topY: 1.68, ringRadius: 1.72 };
      }

      case 'pennant': {
        // Nepalrawr: beveled double-triangular pennant (~2.3 tall, ~2.0 wide, ~0.9 thick) + white teeth
        const nepalShape = new THREE.Shape();
        nepalShape.moveTo(-0.95, 0.0);
        nepalShape.lineTo(1.05, 0.0);
        nepalShape.lineTo(-0.05, 1.12);
        nepalShape.lineTo(0.85, 1.12);
        nepalShape.lineTo(-0.95, 2.3);
        nepalShape.closePath();

        const geom = this.trackGeometry(
          new THREE.ExtrudeGeometry(nepalShape, {
            depth: 0.78,
            bevelEnabled: true,
            bevelThickness: 0.06,
            bevelSize: 0.06,
            bevelSegments: 2,
            curveSegments: 1,
          }),
        );
        geom.translate(0, 0, -0.39);

        // Normalize UVs onto [0, 1] matching FlagCanvas getFlatFlagTexture('nepal')
        const pos = geom.getAttribute('position') as THREE.BufferAttribute;
        const uv = geom.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          const u = clamp((pos.getX(i) + 0.95) / 2.0, 0, 1);
          const v = clamp(pos.getY(i) / 2.3, 0, 1);
          uv.setXY(i, u, v);
        }
        uv.needsUpdate = true;
        geom.computeBoundingSphere();

        const flatTex = getFlatFlagTexture(nationId, skin);
        const frontMat = this.trackMaterial(
          new THREE.MeshToonMaterial({
            map: flatTex,
            gradientMap,
          }),
        );
        const borderMat = this.trackMaterial(
          new THREE.MeshToonMaterial({
            color: 0x003893,
            gradientMap,
          }),
        );
        this.bodyEmissiveMaterials.push(frontMat, borderMat);

        const bodyMesh = new THREE.Mesh(geom, [frontMat, borderMat]);
        bodyMesh.name = 'countryball-body';
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        bodyMesh.position.y = 0.08;

        const outline = this.createInkOutline(geom, 0.08);
        bodyMesh.add(outline);
        this.bodyGroup.add(bodyMesh);

        // Crisp row of white triangular teeth along the inner notch (ONLY canon mouth!)
        this.buildNepalTeeth(bodyMesh);

        return { topY: 2.48, ringRadius: 1.5 };
      }

      case 'slab': {
        // Reichtangle: tall ominous 1.45 × 3.1 × 1.05 vertical beveled slab
        const geom = this.trackGeometry(createBeveledBoxGeometry(1.45, 3.1, 1.05, 0.09));
        const sharedMats = getBoxFlagMaterials(nationId, skin);
        const mats = sharedMats.map((m) => this.trackMaterial(m.clone()));
        this.bodyEmissiveMaterials.push(...mats);

        const bodyMesh = new THREE.Mesh(geom, mats);
        bodyMesh.name = 'countryball-body';
        bodyMesh.castShadow = true;
        bodyMesh.receiveShadow = true;
        bodyMesh.position.y = 1.62;

        const outline = this.createInkOutline(geom, 0.08);
        bodyMesh.add(outline);
        this.bodyGroup.add(bodyMesh);

        return { topY: 3.24, ringRadius: 1.38 };
      }
    }
  }

  private buildNepalTeeth(parent: THREE.Object3D): void {
    const teethGroup = new THREE.Group();
    teethGroup.name = 'nepal-teeth';

    const toothGeo = this.trackGeometry(new THREE.ConeGeometry(0.105, 0.24, 4));
    const toothMat = this.trackMaterial(
      new THREE.MeshToonMaterial({
        color: 0xffffff,
        gradientMap: getToonGradientMap(),
      }),
    );
    const toothRimMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x111111,
        side: THREE.BackSide,
      }),
    );

    const addTooth = (x: number, y: number, z: number, rotZ: number): void => {
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.position.set(x, y, z);
      tooth.rotation.z = rotZ;
      tooth.castShadow = true;

      const rim = new THREE.Mesh(toothGeo, toothRimMat);
      rim.scale.set(1.22, 1.12, 1.22);
      tooth.add(rim);

      teethGroup.add(tooth);
    };

    // Upper jaw teeth hanging down from inner horizontal shelf (P2=(-0.05, 1.12) -> P3=(0.85, 1.12))
    const upperXs = [0.12, 0.34, 0.56, 0.76];
    for (const tx of upperXs) {
      addTooth(tx, 1.0, 0.16, Math.PI);
      addTooth(tx, 1.0, -0.16, Math.PI);
    }

    // Lower jaw teeth rising up-right from lower hypotenuse (P2=(-0.05, 1.12) -> P1=(1.05, 0.0))
    const lowerFracs = [0.24, 0.46, 0.68, 0.86];
    for (const f of lowerFracs) {
      const lx = -0.05 + 1.1 * f + 0.06;
      const ly = 1.12 * (1 - f) + 0.09;
      addTooth(lx, ly, 0.16, -Math.PI * 0.25);
      addTooth(lx, ly, -0.16, -Math.PI * 0.25);
    }

    parent.add(teethGroup);
  }

  private buildEyes(nationId: string, shape: NationShape): EyeRig {
    const isPinprick = nationId === 'reichtangle';
    const isUsa = nationId === 'usa';

    const whiteMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
      }),
    );
    const blackMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x111111,
      }),
    );

    // Position eyes cleanly on the +Z front face for each canon geometry
    let leftPos: THREE.Vector3;
    let rightPos: THREE.Vector3;
    let leftRotY = 0;
    let rightRotY = 0;
    let eyeRotX = 0;
    let eyeRadius = 0.23;

    switch (shape) {
      case 'sphere':
        leftPos = new THREE.Vector3(-0.36, 1.35, 1.18);
        rightPos = new THREE.Vector3(0.36, 1.35, 1.18);
        leftRotY = -0.28;
        rightRotY = 0.28;
        eyeRotX = -0.14;
        break;
      case 'cube':
        leftPos = new THREE.Vector3(-0.35, 1.2, 0.98);
        rightPos = new THREE.Vector3(0.35, 1.2, 0.98);
        break;
      case 'brick':
        leftPos = new THREE.Vector3(-0.44, 0.96, 0.71);
        rightPos = new THREE.Vector3(0.44, 0.96, 0.71);
        eyeRadius = 0.22;
        break;
      case 'pennant':
        // Positioned inside the upper-mid crimson body of Nepalrawr
        leftPos = new THREE.Vector3(-0.56, 1.48, 0.51);
        rightPos = new THREE.Vector3(-0.08, 1.48, 0.51);
        eyeRadius = 0.19;
        break;
      case 'slab':
        // Reichtangle: tiny white pinprick eyes glaring from upper black band
        leftPos = new THREE.Vector3(-0.24, 2.32, 0.56);
        rightPos = new THREE.Vector3(0.24, 2.32, 0.56);
        eyeRadius = 0.08;
        break;
    }

    const whiteGeo = this.trackGeometry(new THREE.SphereGeometry(eyeRadius, 14, 12));
    whiteGeo.scale(isPinprick ? 1.0 : 0.88, isPinprick ? 1.0 : 1.08, 0.34);

    const rimGeo = this.trackGeometry(new THREE.SphereGeometry(eyeRadius * 1.22, 14, 12));
    rimGeo.scale(isPinprick ? 1.0 : 0.88, isPinprick ? 1.0 : 1.08, 0.28);

    const browGeo = this.trackGeometry(
      new THREE.BoxGeometry(eyeRadius * 2.4, eyeRadius * 0.55, 0.09),
    );

    const xBarLen = eyeRadius * 2.15;
    const xBarThick = Math.max(0.05, eyeRadius * 0.42);
    const xBarGeo = this.trackGeometry(new THREE.BoxGeometry(xBarLen, xBarThick, 0.06));
    const xOuterGeo = this.trackGeometry(
      new THREE.BoxGeometry(xBarLen + 0.07, xBarThick + 0.07, 0.045),
    );

    const createSingleEye = (
      pos: THREE.Vector3,
      rotY: number,
      side: 'left' | 'right',
    ): {
      group: THREE.Group;
      normal: THREE.Group;
      dead: THREE.Group;
      brow: THREE.Mesh;
    } => {
      const group = new THREE.Group();
      group.name = `eye-${side}`;
      group.position.copy(pos);
      group.rotation.set(eyeRotX, rotY, 0);

      // Normal white-only eye with thick black outline (NO pupils!)
      const normal = new THREE.Group();
      const rim = new THREE.Mesh(rimGeo, blackMat);
      rim.position.z = -0.025;
      const white = new THREE.Mesh(whiteGeo, whiteMat);
      white.position.z = 0.015;
      normal.add(rim, white);

      // Angled brow eyelid shown during aiming/angry state
      const brow = new THREE.Mesh(browGeo, blackMat);
      brow.position.set(0, eyeRadius * 0.92, 0.06);
      brow.visible = false;
      normal.add(brow);
      group.add(normal);

      // Dead bold black-and-white X cross-eye
      const dead = new THREE.Group();
      dead.visible = false;
      for (const angle of [Math.PI * 0.25, -Math.PI * 0.25]) {
        const backBar = new THREE.Mesh(xOuterGeo, blackMat);
        backBar.rotation.z = angle;
        backBar.position.z = 0.02;
        const frontBar = new THREE.Mesh(xBarGeo, whiteMat);
        frontBar.rotation.z = angle;
        frontBar.position.z = 0.045;
        dead.add(backBar, frontBar);
      }
      group.add(dead);

      this.bodyGroup.add(group);
      return { group, normal, dead, brow };
    };

    const left = createSingleEye(leftPos, leftRotY, 'left');
    const right = createSingleEye(rightPos, rightRotY, 'right');

    // USA wears opaque black shades over eyes by default; reveal wide white eyes on panic & X on dead!
    if (isUsa) {
      left.normal.visible = false;
      right.normal.visible = false;
    }

    return {
      leftGroup: left.group,
      rightGroup: right.group,
      leftNormal: left.normal,
      rightNormal: right.normal,
      leftDead: left.dead,
      rightDead: right.dead,
      leftBrow: left.brow,
      rightBrow: right.brow,
      leftBasePos: leftPos.clone(),
      rightBasePos: rightPos.clone(),
      isPinprick,
      isUsa,
    };
  }

  private buildAccessory(accessory: AccessoryId, _shape: NationShape): void {
    const gradientMap = getToonGradientMap();
    const toon = (color: number): THREE.MeshToonMaterial =>
      this.trackMaterial(new THREE.MeshToonMaterial({ color, gradientMap }));
    const basic = (color: number, opacity = 1): THREE.MeshBasicMaterial =>
      this.trackMaterial(
        new THREE.MeshBasicMaterial({
          color,
          transparent: opacity < 1,
          opacity,
          depthWrite: opacity >= 1,
        }),
      );

    const addPart = (
      parent: THREE.Object3D,
      geom: THREE.BufferGeometry,
      mat: THREE.Material,
      pos: [number, number, number],
      rot: [number, number, number] = [0, 0, 0],
      castShadow = true,
    ): THREE.Mesh => {
      this.trackGeometry(geom);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      mesh.castShadow = castShadow;
      parent.add(mesh);
      return mesh;
    };

    switch (accessory) {
      case 'plunger': {
        // Poland: iconic toilet plunger strapped jauntily on side/back
        const group = new THREE.Group();
        group.name = 'acc-plunger';
        group.position.set(1.05, 1.55, -0.35);
        group.rotation.set(-0.25, 0.2, -0.58);

        const woodMat = toon(0xb57c4a);
        const rubberMat = this.trackMaterial(
          new THREE.MeshToonMaterial({
            color: 0xc84b31,
            gradientMap,
            side: THREE.DoubleSide,
          }),
        );

        addPart(group, new THREE.CylinderGeometry(0.065, 0.065, 1.55, 10), woodMat, [0, 0.08, 0]);
        addPart(
          group,
          new THREE.SphereGeometry(0.32, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56),
          rubberMat,
          [0, 1.12, 0],
          [Math.PI, 0, 0],
        );
        addPart(
          group,
          new THREE.TorusGeometry(0.31, 0.055, 8, 16),
          rubberMat,
          [0, 1.16, 0],
          [Math.PI * 0.5, 0, 0],
        );
        this.bodyGroup.add(group);
        break;
      }

      case 'sunglasses': {
        // USA: sleek black aviator shades + subtle comic white glare + bridge & temples
        const group = new THREE.Group();
        group.name = 'acc-sunglasses';
        this.sunglassesBaseY = 1.38;
        group.position.set(0, this.sunglassesBaseY, 1.24);

        const frameMat = basic(0x111111);
        const glareMat = basic(0xffffff, 0.7);

        // Twin black lenses angled gently to hug the sphere
        const lensGeoL = new THREE.BoxGeometry(0.46, 0.3, 0.08);
        const lensL = addPart(group, lensGeoL, frameMat, [-0.35, 0, -0.05], [-0.08, -0.26, 0]);
        const lensGeoR = new THREE.BoxGeometry(0.46, 0.3, 0.08);
        const lensR = addPart(group, lensGeoR, frameMat, [0.35, 0, -0.05], [-0.08, 0.26, 0]);

        // Diagonal white comic glare streaks on lenses
        addPart(lensL, new THREE.BoxGeometry(0.06, 0.24, 0.02), glareMat, [-0.1, 0.01, 0.045], [0, 0, -0.45], false);
        addPart(lensR, new THREE.BoxGeometry(0.06, 0.24, 0.02), glareMat, [-0.1, 0.01, 0.045], [0, 0, -0.45], false);

        // Bridge + top brow bar + side arms
        addPart(group, new THREE.BoxGeometry(0.32, 0.07, 0.07), frameMat, [0, 0.07, 0.01]);
        addPart(group, new THREE.BoxGeometry(0.06, 0.06, 0.72), frameMat, [-0.62, 0.04, -0.38], [0, -0.22, 0]);
        addPart(group, new THREE.BoxGeometry(0.06, 0.06, 0.72), frameMat, [0.62, 0.04, -0.38], [0, 0.22, 0]);

        this.bodyGroup.add(group);
        this.sunglassesGroup = group;
        break;
      }

      case 'tophat_monocle': {
        // UK: glossy black top hat + crimson ribbon + gleaming gold monocle over right eye
        const hat = new THREE.Group();
        hat.name = 'acc-tophat';
        hat.position.set(0.06, 2.24, -0.04);
        hat.rotation.set(-0.08, 0, -0.1);

        const blackHatMat = toon(0x1b1c20);
        const bandMat = toon(0xb81d24);
        const goldMat = toon(0xf2c12e);
        const glassMat = basic(0xb8ecff, 0.32);

        addPart(hat, new THREE.CylinderGeometry(0.76, 0.76, 0.08, 20), blackHatMat, [0, 0, 0]);
        addPart(hat, new THREE.CylinderGeometry(0.54, 0.48, 0.88, 20), blackHatMat, [0, 0.46, 0]);
        addPart(hat, new THREE.CylinderGeometry(0.505, 0.495, 0.14, 20), bandMat, [0, 0.12, 0]);
        this.bodyGroup.add(hat);

        // Gold monocle over right eye (+X)
        const monocle = new THREE.Group();
        monocle.name = 'acc-monocle';
        monocle.position.set(0.37, 1.35, 1.24);
        monocle.rotation.set(-0.14, 0.28, 0);
        addPart(monocle, new THREE.TorusGeometry(0.27, 0.036, 8, 20), goldMat, [0, 0, 0]);
        addPart(monocle, new THREE.CircleGeometry(0.25, 18), glassMat, [0, 0, -0.01], [0, 0, 0], false);
        addPart(monocle, new THREE.CylinderGeometry(0.016, 0.016, 0.46, 6), goldMat, [0.24, -0.34, -0.06], [0.1, 0, 0.18]);
        this.bodyGroup.add(monocle);
        break;
      }

      case 'beret': {
        // France: jaunty tilted dark navy beret + top stem
        const group = new THREE.Group();
        group.name = 'acc-beret';
        group.position.set(-0.22, 2.18, -0.06);
        group.rotation.set(-0.12, 0.1, 0.3);

        const navyMat = toon(0x1b2a4a);
        const discGeo = new THREE.SphereGeometry(0.76, 18, 12);
        discGeo.scale(1.12, 0.34, 1.08);
        addPart(group, discGeo, navyMat, [0, 0.08, 0]);
        addPart(group, new THREE.CylinderGeometry(0.045, 0.035, 0.22, 8), navyMat, [0.06, 0.34, 0], [0, 0, -0.25]);
        this.bodyGroup.add(group);
        break;
      }

      case 'pickelhaube': {
        // Germany: dark imperial helmet dome + visor + gleaming gold brass spike
        const group = new THREE.Group();
        group.name = 'acc-pickelhaube';
        group.position.set(0, 1.98, 0);

        const helmMat = toon(0x23272c);
        const goldMat = toon(0xe6b830);

        addPart(
          group,
          new THREE.SphereGeometry(0.95, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
          helmMat,
          [0, -0.18, 0],
        );
        // Front visor brim
        addPart(group, new THREE.CylinderGeometry(0.98, 1.04, 0.08, 18, 1, false, -0.7, 1.4), helmMat, [0, 0.02, 0.08], [0.22, 0, 0]);
        // Gold baseplate & tall spike
        addPart(group, new THREE.CylinderGeometry(0.24, 0.28, 0.08, 14), goldMat, [0, 0.74, 0]);
        addPart(group, new THREE.ConeGeometry(0.12, 0.68, 12), goldMat, [0, 1.1, 0]);
        // Front gold trim badge
        addPart(group, new THREE.SphereGeometry(0.14, 10, 8), goldMat, [0, 0.34, 0.88]);
        this.bodyGroup.add(group);
        break;
      }

      case 'ushanka': {
        // Russia: fluffy winter fur cap + side ear flaps + crimson star badge
        const group = new THREE.Group();
        group.name = 'acc-ushanka';
        group.position.set(0, 1.92, -0.02);

        const furMat = toon(0x4a433d);
        const visorMat = toon(0x5b524b);
        const starMat = toon(0xd62828);

        // Crown
        addPart(group, new THREE.CylinderGeometry(0.86, 0.92, 0.62, 16), furMat, [0, 0.28, 0]);
        // Front fur cuff
        addPart(group, new THREE.BoxGeometry(1.22, 0.48, 0.32), visorMat, [0, 0.25, 0.74]);
        // Hanging side ear flaps
        addPart(group, new THREE.BoxGeometry(0.26, 0.82, 0.52), furMat, [-0.94, -0.18, 0.02], [0, 0, 0.14]);
        addPart(group, new THREE.BoxGeometry(0.26, 0.82, 0.52), furMat, [0.94, -0.18, 0.02], [0, 0, -0.14]);
        // Red star emblem centered on front cuff
        addPart(group, new THREE.OctahedronGeometry(0.15, 0), starMat, [0, 0.28, 0.94], [0, 0, Math.PI * 0.25]);
        this.bodyGroup.add(group);
        break;
      }

      case 'headband': {
        // Japan: white hachimaki band + bold red forehead circle + fluttering rear tails
        const group = new THREE.Group();
        group.name = 'acc-headband';
        group.position.set(0, 1.72, 0);

        const whiteMat = toon(0xfafafa);
        const redMat = toon(0xbc002d);

        addPart(group, new THREE.TorusGeometry(1.06, 0.11, 8, 28), whiteMat, [0, 0, 0], [Math.PI * 0.5, 0, 0]);
        addPart(group, new THREE.CircleGeometry(0.14, 16), redMat, [0, 0.02, 1.18], [-0.15, 0, 0], false);

        // Knot + two fluttering cloth tails at the back (-Z)
        const tails = new THREE.Group();
        tails.name = 'headband-tails';
        tails.position.set(0, 0, -1.1);
        addPart(tails, new THREE.SphereGeometry(0.14, 10, 8), whiteMat, [0, 0, 0]);
        addPart(tails, new THREE.BoxGeometry(0.16, 0.05, 0.78), whiteMat, [-0.16, -0.08, -0.38], [0.22, -0.34, 0.12]);
        addPart(tails, new THREE.BoxGeometry(0.16, 0.05, 0.78), whiteMat, [0.16, -0.12, -0.38], [0.28, 0.34, -0.12]);
        group.add(tails);
        this.headbandTails = tails;

        this.bodyGroup.add(group);
        break;
      }

      case 'chefhat': {
        // Italy: crisp white chef toque (band + puffy 5-lobe cloud crown)
        const group = new THREE.Group();
        group.name = 'acc-chefhat';
        group.position.set(0, 2.18, -0.02);
        group.rotation.set(-0.08, 0, 0.08);

        const whiteMat = toon(0xfafafa);

        addPart(group, new THREE.CylinderGeometry(0.64, 0.58, 0.36, 16), whiteMat, [0, 0.12, 0]);
        addPart(group, new THREE.SphereGeometry(0.46, 14, 12), whiteMat, [0, 0.58, 0]);
        addPart(group, new THREE.SphereGeometry(0.38, 12, 10), whiteMat, [-0.36, 0.48, 0.12]);
        addPart(group, new THREE.SphereGeometry(0.38, 12, 10), whiteMat, [0.36, 0.48, 0.12]);
        addPart(group, new THREE.SphereGeometry(0.36, 12, 10), whiteMat, [-0.24, 0.52, -0.28]);
        addPart(group, new THREE.SphereGeometry(0.36, 12, 10), whiteMat, [0.24, 0.52, -0.28]);
        this.bodyGroup.add(group);
        break;
      }

      case 'coonskin': {
        // Canada: warm fur cap dome + iconic striped raccoon tail down the back
        const group = new THREE.Group();
        group.name = 'acc-coonskin';
        group.position.set(0, 2.02, -0.02);

        const brownMat = toon(0x7c4d2b);
        const darkMat = toon(0x2d1d12);

        addPart(
          group,
          new THREE.SphereGeometry(0.92, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
          brownMat,
          [0, -0.12, 0],
        );
        // Fluffy brim band
        addPart(group, new THREE.TorusGeometry(0.86, 0.16, 8, 22), brownMat, [0, 0.04, 0], [Math.PI * 0.5, 0, 0]);

        // Striped tail trailing down the back (-Z)
        for (let i = 0; i < 6; i++) {
          const mat = i % 2 === 0 ? darkMat : brownMat;
          const segRadius = 0.19 - i * 0.014;
          addPart(
            group,
            new THREE.CylinderGeometry(segRadius, segRadius * 0.94, 0.22, 10),
            mat,
            [0.08 * Math.sin(i * 0.6), -0.14 - i * 0.18, -0.96 - i * 0.08],
            [0.38, 0, 0.1],
          );
        }
        this.bodyGroup.add(group);
        break;
      }

      case 'viking': {
        // Sweden: steel Viking helmet + center ridge + twin curved cream horns
        const group = new THREE.Group();
        group.name = 'acc-viking';
        group.position.set(0, 1.98, 0);

        const steelMat = toon(0x7b8794);
        const rimMat = toon(0x52606d);
        const hornMat = toon(0xf3e5c3);

        addPart(
          group,
          new THREE.SphereGeometry(0.95, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
          steelMat,
          [0, -0.18, 0],
        );
        addPart(group, new THREE.TorusGeometry(0.94, 0.09, 8, 24), rimMat, [0, -0.08, 0], [Math.PI * 0.5, 0, 0]);
        addPart(group, new THREE.BoxGeometry(0.14, 0.85, 1.02), rimMat, [0, 0.34, 0]);

        // Twin curved Viking horns (two tapered cones angled upward on each side)
        for (const side of [-1, 1]) {
          const horn = new THREE.Group();
          horn.position.set(side * 0.86, 0.24, 0.02);
          horn.rotation.set(0, 0, side * -1.05);
          addPart(horn, new THREE.CylinderGeometry(0.11, 0.18, 0.46, 10), hornMat, [0, 0.2, 0]);
          addPart(
            horn,
            new THREE.ConeGeometry(0.11, 0.52, 10),
            hornMat,
            [-side * 0.14, 0.58, 0],
            [0, 0, side * 0.62],
          );
          group.add(horn);
        }

        this.bodyGroup.add(group);
        break;
      }

      case 'montera': {
        // Spain: matador hat, flattened black crown with a round lobe on each side + gold trim
        const group = new THREE.Group();
        group.name = 'acc-montera';
        group.position.set(0, 2.28, -0.02);
        const blackMat = toon(0x1a1a1a);
        const goldMat = toon(0xd4a017);
        const crown = new THREE.SphereGeometry(0.7, 18, 12);
        crown.scale(1.1, 0.45, 0.85);
        addPart(group, crown, blackMat, [0, 0.05, 0]);
        for (const side of [-1, 1]) {
          addPart(group, new THREE.SphereGeometry(0.3, 12, 10), blackMat, [side * 0.78, 0.08, 0]);
          addPart(group, new THREE.SphereGeometry(0.07, 8, 6), goldMat, [side * 0.78, 0.08, 0.28]);
        }
        const trim = addPart(group, new THREE.TorusGeometry(0.7, 0.045, 8, 24), goldMat, [0, -0.12, 0], [Math.PI * 0.5, 0, 0]);
        trim.scale.set(1.1, 0.85, 1);
        this.bodyGroup.add(group);
        break;
      }

      case 'sombrero': {
        // Mexico: wide straw brim + cone crown + red/green band, tilted back so the brim clears the eyes
        const group = new THREE.Group();
        group.name = 'acc-sombrero';
        group.position.set(0, 2.2, -0.05);
        group.rotation.set(-0.15, 0, 0);
        const strawMat = toon(0xe2b84a);
        addPart(group, new THREE.CylinderGeometry(1.5, 1.5, 0.05, 28), strawMat, [0, 0, 0]);
        addPart(group, new THREE.ConeGeometry(0.5, 0.7, 20), strawMat, [0, 0.38, 0]);
        addPart(group, new THREE.CylinderGeometry(0.52, 0.56, 0.1, 20), toon(0xce1126), [0, 0.1, 0]);
        addPart(group, new THREE.CylinderGeometry(0.5, 0.52, 0.06, 20), toon(0x006847), [0, 0.18, 0]);
        this.bodyGroup.add(group);
        break;
      }

      case 'tulip_clogs': {
        // Netherlands: red tulip side-mounted like the plunger + a pair of wooden clogs under the ball
        const group = new THREE.Group();
        group.name = 'acc-tulip_clogs';
        const tulip = new THREE.Group();
        tulip.position.set(1.1, 1.5, -0.35);
        tulip.rotation.set(-0.25, 0.2, -0.58);
        const stemMat = toon(0x3a7d22);
        const petalMat = toon(0xe0245e);
        addPart(tulip, new THREE.CylinderGeometry(0.04, 0.04, 1.1, 8), stemMat, [0, 0, 0]);
        const leaf = new THREE.SphereGeometry(0.14, 8, 6);
        leaf.scale(0.5, 2.2, 0.2);
        addPart(tulip, leaf, stemMat, [0.12, -0.2, 0], [0, 0, -0.5]);
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2;
          const petal = new THREE.SphereGeometry(0.17, 10, 8);
          petal.scale(0.7, 1.3, 0.55);
          addPart(tulip, petal, petalMat, [Math.sin(a) * 0.1, 0.66, Math.cos(a) * 0.1], [Math.cos(a) * 0.25, 0, -Math.sin(a) * 0.25]);
        }
        group.add(tulip);
        const clogMat = toon(0xf2c14e);
        for (const side of [-1, 1]) {
          const clog = new THREE.SphereGeometry(0.26, 12, 8);
          clog.scale(0.9, 0.6, 1.8);
          addPart(group, clog, clogMat, [side * 0.5, 0.12, 0.6]);
        }
        this.bodyGroup.add(group);
        break;
      }

      case 'army_knife': {
        // Switzerland: red handle with white cross + open steel blade, side-mounted like the plunger
        const group = new THREE.Group();
        group.name = 'acc-army_knife';
        group.position.set(1.42, 1.3, 0.1);
        group.rotation.set(-0.1, 0.35, -0.35);
        addPart(group, new THREE.BoxGeometry(0.34, 1.2, 0.2), toon(0xda291c), [0, 0, 0]);
        const crossMat = toon(0xffffff);
        addPart(group, new THREE.BoxGeometry(0.2, 0.05, 0.02), crossMat, [0, 0.35, 0.11], [0, 0, 0], false);
        addPart(group, new THREE.BoxGeometry(0.05, 0.2, 0.02), crossMat, [0, 0.35, 0.11], [0, 0, 0], false);
        const blade = new THREE.Group();
        blade.position.set(0, 0.6, 0);
        blade.rotation.set(0, 0, -0.9);
        addPart(blade, new THREE.BoxGeometry(0.24, 0.95, 0.05), toon(0x9aa3ae), [0, 0.47, 0]);
        group.add(blade);
        this.bodyGroup.add(group);
        break;
      }

      case 'laurel': {
        // Greece: ring of green leaves around the top of the head, tied with gold at the back
        const group = new THREE.Group();
        group.name = 'acc-laurel';
        const leafMat = toon(0x6b8e23);
        const radius = 1.04;
        const y = 1.95;
        const count = 15;
        for (let i = 0; i < count; i++) {
          const a = -2.6 + (i * 5.2) / (count - 1); // leaves span the front and sides, gap at the back (a = ±π)
          const leaf = new THREE.SphereGeometry(0.12, 8, 6);
          leaf.scale(0.9, 0.5, 2.4);
          addPart(group, leaf, leafMat, [Math.sin(a) * radius, y + (i % 2) * 0.06, Math.cos(a) * radius], [0, a + Math.PI * 0.5 + (i % 2 ? 0.3 : -0.3), 0]);
        }
        const goldMat = toon(0xd4a017);
        addPart(group, new THREE.SphereGeometry(0.1, 8, 6), goldMat, [0, y, -radius]);
        addPart(group, new THREE.BoxGeometry(0.1, 0.4, 0.03), goldMat, [-0.08, y - 0.22, -radius - 0.02], [0, 0, 0.2]);
        addPart(group, new THREE.BoxGeometry(0.1, 0.4, 0.03), goldMat, [0.08, y - 0.22, -radius - 0.02], [0, 0, -0.2]);
        this.bodyGroup.add(group);
        break;
      }

      case 'fez': {
        // Turkey: red truncated cone with a black tassel cord draped over one side
        const group = new THREE.Group();
        group.name = 'acc-fez';
        const redMat = toon(0xc8102e);
        const blackMat = toon(0x111111);
        addPart(group, new THREE.CylinderGeometry(0.42, 0.5, 0.7, 20), redMat, [0, 2.55, 0]);
        addPart(group, new THREE.SphereGeometry(0.06, 8, 6), blackMat, [0, 2.92, 0]);
        // tassel cord hangs from the +x side of the fez down onto the head
        addPart(group, new THREE.CylinderGeometry(0.02, 0.02, 0.6, 6), blackMat, [0.7, 2.2, 0.1], [0, 0, 1.04]);
        addPart(group, new THREE.CylinderGeometry(0.05, 0.08, 0.28, 8), blackMat, [1.02, 1.95, 0.1], [0, 0, 0.5]);
        this.bodyGroup.add(group);
        break;
      }

      case 'nemes': {
        // Egypt: striped headcloth over the top and back, cheek lappets, gold uraeus on the brow
        const group = new THREE.Group();
        group.name = 'acc-nemes';
        const goldMat = toon(0xe8b923);
        const blueMat = toon(0x1d3f9a);
        const R = 1.3;
        const capEnd = Math.PI * 0.36; // top cap (all round) ends above the eyes
        const backEnd = Math.PI * 0.55; // back half-shell hangs lower
        const bands = 8;
        for (let i = 0; i < bands; i++) {
          const mat = i % 2 === 0 ? goldMat : blueMat;
          const t0 = (i * backEnd) / bands;
          const t1 = ((i + 1) * backEnd) / bands;
          const full = t1 <= capEnd;
          const geom = new THREE.SphereGeometry(R, 24, 3, full ? 0 : Math.PI, full ? Math.PI * 2 : Math.PI, t0, t1 - t0);
          addPart(group, geom, mat, [0, 1.2, -0.05]);
        }
        for (const side of [-1, 1]) {
          addPart(group, new THREE.BoxGeometry(0.12, 0.9, 0.4), goldMat, [side * 1.3, 1.35, 0.3]);
          for (const sy of [0.95, 1.35, 1.75]) {
            addPart(group, new THREE.BoxGeometry(0.14, 0.1, 0.42), blueMat, [side * 1.3, sy, 0.3], [0, 0, 0], false);
          }
        }
        addPart(group, new THREE.SphereGeometry(0.1, 8, 6), goldMat, [0, 1.9, 1.08]);
        addPart(group, new THREE.ConeGeometry(0.06, 0.2, 8), goldMat, [0, 2.02, 1.08]);
        this.bodyGroup.add(group);
        break;
      }

      case 'cricket_bat': {
        // India: willow blade, round handle and blue grip, side-mounted like the plunger
        const group = new THREE.Group();
        group.name = 'acc-cricket_bat';
        group.position.set(1.42, 1.25, 0.1);
        group.rotation.set(-0.1, 0.35, -0.35);
        const willowMat = toon(0xe8c88a);
        addPart(group, new THREE.BoxGeometry(0.42, 1.2, 0.1), willowMat, [0, -0.2, 0]);
        addPart(group, new THREE.BoxGeometry(0.07, 1.0, 0.04), toon(0xc9a86a), [0, -0.15, 0.07], [0, 0, 0], false);
        addPart(group, new THREE.CylinderGeometry(0.055, 0.055, 0.55, 10), willowMat, [0, 0.67, 0]);
        addPart(group, new THREE.CylinderGeometry(0.075, 0.075, 0.34, 10), toon(0x1e3a8a), [0, 0.82, 0]);
        this.bodyGroup.add(group);
        break;
      }

      case 'cork_hat': {
        // Australia: outback hat with corks dangling on strings around the front and sides of the brim
        const group = new THREE.Group();
        group.name = 'acc-cork_hat';
        group.position.set(0, 2.2, -0.05);
        const hatMat = toon(0x8b5a2b);
        const corkMat = toon(0xc8a26a);
        const stringMat = toon(0x3b2a1a);
        const brimR = 1.3;
        addPart(group, new THREE.CylinderGeometry(brimR, brimR, 0.06, 28), hatMat, [0, 0, 0]);
        addPart(group, new THREE.CylinderGeometry(0.58, 0.65, 0.5, 20), hatMat, [0, 0.28, 0]);
        for (let i = 0; i < 5; i++) {
          const a = (-80 + i * 40) * (Math.PI / 180);
          const px = Math.sin(a) * brimR;
          const pz = Math.cos(a) * brimR;
          addPart(group, new THREE.CylinderGeometry(0.01, 0.01, 0.32, 4), stringMat, [px, -0.19, pz], [0, 0, 0], false);
          addPart(group, new THREE.CylinderGeometry(0.07, 0.07, 0.17, 8), corkMat, [px, -0.43, pz]);
        }
        this.bodyGroup.add(group);
        break;
      }

      case 'headset': {
        // South Korea: gaming headset, band over the top, RGB-ringed cups and a mic boom curving to the mouth
        const group = new THREE.Group();
        group.name = 'acc-headset';
        const darkMat = toon(0x222222);
        const rgbMat = basic(0x22d3ee);
        addPart(group, new THREE.TorusGeometry(1.33, 0.07, 8, 28, Math.PI), darkMat, [0, 1.3, 0]);
        for (const side of [-1, 1]) {
          addPart(group, new THREE.CylinderGeometry(0.35, 0.35, 0.22, 16), darkMat, [side * 1.33, 1.3, 0], [0, 0, Math.PI * 0.5]);
          addPart(group, new THREE.TorusGeometry(0.26, 0.04, 6, 20), rgbMat, [side * 1.46, 1.3, 0], [0, Math.PI * 0.5, 0], false);
        }
        const boom = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-1.4, 1.1, 0.2),
          new THREE.Vector3(-1.3, 0.9, 0.75),
          new THREE.Vector3(-0.95, 0.85, 1.2),
          new THREE.Vector3(-0.6, 0.85, 1.38),
        ]);
        addPart(group, new THREE.TubeGeometry(boom, 16, 0.035, 6), darkMat, [0, 0, 0], [0, 0, 0], false);
        addPart(group, new THREE.SphereGeometry(0.08, 8, 6), darkMat, [-0.6, 0.85, 1.38]);
        this.bodyGroup.add(group);
        break;
      }

      case 'none':
        break;
    }
  }

  private buildActiveIndicator(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'active-diamond-indicator';

    const diamondGeo = this.trackGeometry(new THREE.OctahedronGeometry(0.42, 0));
    diamondGeo.scale(0.84, 1.38, 0.84);

    const diamondMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xef233c,
      }),
    );
    const diamondMesh = new THREE.Mesh(diamondGeo, diamondMat);
    const outline = this.createInkOutline(diamondGeo, 0.06);
    diamondMesh.add(outline);

    group.add(diamondMesh);
    return group;
  }

  private buildPoisonIndicator(ringRadius: number): THREE.Group {
    const group = new THREE.Group();
    group.name = 'poison-indicator';

    const haloRadius = Math.max(0.85, ringRadius * 0.72);
    const haloGeo = this.trackGeometry(new THREE.TorusGeometry(haloRadius, 0.075, 8, 24));
    haloGeo.rotateX(Math.PI * 0.5);

    const haloMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0x84cc16,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      }),
    );
    const haloMesh = new THREE.Mesh(haloGeo, haloMat);
    group.add(haloMesh);

    const bubbleGeo = this.trackGeometry(new THREE.SphereGeometry(0.14, 8, 8));
    const bubbleMat = this.trackMaterial(
      new THREE.MeshBasicMaterial({
        color: 0xa3e635,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      }),
    );
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2;
      const bubble = new THREE.Mesh(bubbleGeo, bubbleMat);
      bubble.position.set(
        Math.cos(angle) * haloRadius,
        0.16 + (i % 2) * 0.12,
        Math.sin(angle) * haloRadius,
      );
      group.add(bubble);
    }

    return group;
  }

  private updateEyes(eyeState: EyeState, time: number, phaseOffset: number): void {
    const {
      leftGroup,
      rightGroup,
      leftNormal,
      rightNormal,
      leftDead,
      rightDead,
      leftBrow,
      rightBrow,
      leftBasePos,
      rightBasePos,
      isPinprick,
      isUsa,
    } = this.eyeRig;

    // Reset baseline transforms
    leftGroup.position.copy(leftBasePos);
    rightGroup.position.copy(rightBasePos);
    leftNormal.scale.set(1, 1, 1);
    rightNormal.scale.set(1, 1, 1);
    leftNormal.rotation.z = 0;
    rightNormal.rotation.z = 0;
    leftBrow.visible = false;
    rightBrow.visible = false;

    const isDead = eyeState === 'dead';
    leftDead.visible = isDead;
    rightDead.visible = isDead;

    if (isUsa && this.sunglassesGroup) {
      // USA expresses state via sleek sunglasses tilt/lift + white eyes peeking on panic + X on dead
      this.sunglassesGroup.position.y = this.sunglassesBaseY;
      this.sunglassesGroup.rotation.set(0, 0, 0);
      leftNormal.visible = false;
      rightNormal.visible = false;

      if (eyeState === 'aiming') {
        this.sunglassesGroup.rotation.x = 0.14;
      } else if (eyeState === 'panic') {
        // Sunglasses jolt up onto forehead, revealing wide panicked white eyes!
        this.sunglassesGroup.position.y = this.sunglassesBaseY + 0.34;
        this.sunglassesGroup.rotation.x = -0.35;
        leftNormal.visible = true;
        rightNormal.visible = true;
        leftNormal.scale.set(1.16, 1.28, 1);
        rightNormal.scale.set(1.16, 1.28, 1);
      } else if (eyeState === 'hurt') {
        this.sunglassesGroup.rotation.z = 0.22;
        this.sunglassesGroup.position.y = this.sunglassesBaseY - 0.05;
      } else if (isDead) {
        this.sunglassesGroup.rotation.z = -0.18;
        // Bring X cross-eyes cleanly in front of lenses
        leftGroup.position.z = leftBasePos.z + 0.12;
        rightGroup.position.z = rightBasePos.z + 0.12;
      }
      return;
    }

    leftNormal.visible = !isDead;
    rightNormal.visible = !isDead;
    if (isDead) {
      return;
    }

    switch (eyeState) {
      case 'idle': {
        // Periodic blink pulse every ~4.1s
        const blinkCycle = (time + phaseOffset * 4.1) % 4.1;
        let blinkScaleY = 1.0;
        if (!isPinprick && blinkCycle > 3.94) {
          const t = (blinkCycle - 3.94) / 0.16;
          blinkScaleY = Math.max(0.12, 1.0 - Math.sin(t * Math.PI) * 0.9);
        }
        leftNormal.scale.set(1, blinkScaleY, 1);
        rightNormal.scale.set(1, blinkScaleY, 1);
        break;
      }

      case 'aiming': {
        // Determined angry inward slant: left eye '\' (-0.32), right eye '/' (+0.32)
        leftNormal.scale.set(1.06, 0.72, 1);
        rightNormal.scale.set(1.06, 0.72, 1);
        leftNormal.rotation.z = -0.32;
        rightNormal.rotation.z = 0.32;
        if (!isPinprick) {
          leftBrow.visible = true;
          rightBrow.visible = true;
        }
        break;
      }

      case 'panic': {
        // Wide startled eyes (1.25×) with nervous micro-tremor
        const jitter = Math.sin(time * 42) * 0.025;
        const wideScale = isPinprick ? 1.5 : 1.26;
        leftNormal.scale.set(1.16, wideScale, 1);
        rightNormal.scale.set(1.16, wideScale, 1);
        leftGroup.position.x = leftBasePos.x + jitter;
        rightGroup.position.x = rightBasePos.x - jitter;
        break;
      }

      case 'hurt': {
        // Asymmetrical wincing/squinted wobbly eyes
        const wobble = Math.sin(time * 24) * 0.08;
        leftNormal.scale.set(1.12, 0.38, 1);
        rightNormal.scale.set(0.92, 0.58, 1);
        leftNormal.rotation.z = 0.24 + wobble;
        rightNormal.rotation.z = -0.28 - wobble;
        break;
      }
    }
  }

  /** One pair for all five kinds: `syncShoes` colours and stretches it. Big, so the ball doesn't hide them from behind. */
  private buildShoes(): void {
    this.shoes.name = 'shoes';
    this.snorkel.name = 'snorkel';
    this.spikes.name = 'spikes';
    const toon = (color: number) =>
      this.trackMaterial(new THREE.MeshToonMaterial({ color, gradientMap: getToonGradientMap() }));
    this.shoeMat = toon(0xffffff);
    const soleMat = toon(0xf4f4f4);
    const upperGeo = this.trackGeometry(new THREE.BoxGeometry(0.62, 0.42, 1.5));
    const soleGeo = this.trackGeometry(new THREE.BoxGeometry(0.72, 0.12, 1.64));
    const spikeGeo = this.trackGeometry(new THREE.ConeGeometry(0.07, 0.32, 6));
    spikeGeo.rotateX(Math.PI / 2);
    const spikeMat = toon(0x6b7a86);
    for (const side of [-1, 1]) {
      for (const x of [-0.15, 0.15]) {
        const spike = new THREE.Mesh(spikeGeo, spikeMat);
        spike.position.set(side * 0.68 + x, 0.12, 1.08);
        this.spikes.add(spike);
      }
      const foot = new THREE.Group();
      foot.position.set(side * 0.68, 0, 0.15);
      const upper = new THREE.Mesh(upperGeo, this.shoeMat);
      upper.name = 'shoe';
      upper.position.y = 0.33;
      upper.add(this.createInkOutline(upperGeo, 0.05));
      const sole = new THREE.Mesh(soleGeo, soleMat);
      sole.position.y = 0.06;
      foot.add(upper, sole);
      this.shoes.add(foot);
    }
    this.shoes.add(this.spikes);

    const pipeMat = toon(SHOE_COLORS.water_shoes);
    const pipe = new THREE.Mesh(this.trackGeometry(new THREE.CylinderGeometry(0.09, 0.09, 1.7, 8)), pipeMat);
    pipe.position.set(1.22, 1.75, 0.35);
    const mouth = new THREE.Mesh(this.trackGeometry(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 8)), pipeMat);
    mouth.position.set(0.86, 0.9, 0.72);
    mouth.rotation.set(0, 0.8, Math.PI / 2);
    this.snorkel.add(pipe, mouth);

    // On its back, where the camera behind it sees it.
    this.tank.name = 'tank';
    const tankGeo = this.trackGeometry(new THREE.CapsuleGeometry(0.36, 0.95, 4, 12));
    const tank = new THREE.Mesh(tankGeo, toon(SHOE_COLORS.water_shoes));
    tank.position.set(0, 1.3, -1.42);
    tank.add(this.createInkOutline(tankGeo, 0.05));
    const valve = new THREE.Mesh(this.trackGeometry(new THREE.CylinderGeometry(0.14, 0.14, 0.3, 8)), soleMat);
    valve.position.set(0, 2.25, -1.42);
    this.tank.add(tank, valve);

    this.bodyGroup.add(this.shoes, this.snorkel, this.tank);
    this.syncShoes(undefined);
  }

  private syncShoes(kind: ShoeId | undefined): void {
    this.shoes.visible = kind !== undefined;
    this.snorkel.visible = kind === 'water_shoes';
    this.spikes.visible = kind === 'ice_shoes';
    this.tank.visible = kind === 'scuba';
    if (!kind) return;
    this.shoeMat.color.setHex(SHOE_COLORS[kind]);
    this.shoes.scale.z = kind === 'water_shoes' ? 1.4 : kind === 'scuba' ? 1.7 : 1; // flippers
  }

  private applyOpacity(opacity: number): void {
    const clamped = clamp(opacity, 0, 1);
    if (Math.abs(clamped - this.lastOpacity) < 0.004) {
      return;
    }
    this.lastOpacity = clamped;
    const isFaded = clamped < 0.99;

    for (const entry of this.fadeMaterials) {
      const mat = entry.material;
      const nextTransparent = isFaded ? true : entry.baseTransparent;
      const nextOpacity = entry.baseOpacity * clamped;
      const nextDepthWrite = isFaded ? clamped > 0.55 && entry.baseDepthWrite : entry.baseDepthWrite;

      if (mat.transparent !== nextTransparent) {
        mat.transparent = nextTransparent;
        mat.needsUpdate = true;
      }
      mat.opacity = nextOpacity;
      mat.depthWrite = nextDepthWrite;
    }
  }

  /** Hides the active diamond until the next sync. */
  hideMarker(): void {
    this.activeIndicator.visible = false;
  }

  /** Raises the active diamond so a scaled-up nameplate doesn't cover it. */
  setIndicatorLift(lift: number): void {
    this.indicatorLift = lift;
  }

  /** Turns the ball once backwards, from the next sync; a call while turning starts over. */
  playBackflip(): void {
    this.flipStart = 'next';
  }

  /**
   * Synchronize 3D mesh transforms, squash-and-stretch locomotion, eye states,
   * active indicator, and crater-camera opacity fade with authoritative UnitState.
   */
  sync(
    unit: UnitState,
    isActive: boolean,
    time: number,
    opacity = 1.0,
    hideActiveIndicator = false,
    activeBuffs?: { overcharge?: boolean; lowGravity?: boolean },
  ): void {
    if (this.disposed) return;

    if (!unit.alive) {
      this.root.visible = false;
      this.poisonIndicator.visible = false;
      this.iceShell.visible = false;
      this.overchargeAura.visible = false;
      this.lowgAura.visible = false;
      if (this.isPoisonTinted) {
        for (const mat of this.bodyEmissiveMaterials) {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 1.0;
        }
        this.isPoisonTinted = false;
      }
      return;
    }
    this.root.visible = true;

    this.syncShoes(unit.shoes?.kind);

    const fullyHiddenForFps = opacity <= 0.01;
    this.bodyGroup.visible = !fullyHiddenForFps;
    this.groundRing.visible = !fullyHiddenForFps;

    // Position root at unit.pos (scaled feet land at unit.pos.y - UNIT_COLLISION_RADIUS)
    this.root.position.set(unit.pos.x, unit.pos.y, unit.pos.z);

    // Smooth upright yaw toward unit.yaw
    if (!this.hasSyncedOnce) {
      this.currentYaw = unit.yaw;
      this.hasSyncedOnce = true;
    } else {
      const deltaYaw = wrapAngle(unit.yaw - this.currentYaw);
      this.currentYaw = wrapAngle(this.currentYaw + deltaYaw * 0.28);
    }

    const phaseOffset = hashUnitPhase(unit.id);
    const horizSpeed = Math.hypot(unit.vel.x, unit.vel.z);

    // Squash-and-stretch hop & subtle breathing
    let sy = 1.0;
    let hopLift = 0.0;
    let waddleRoll = 0.0;

    if (!unit.grounded) {
      const airStretch = clamp(unit.vel.y * 0.024, -0.18, 0.22);
      sy = 1.0 + airStretch;
    } else if (horizSpeed > 0.25) {
      const moveStrength = clamp(horizSpeed / 6.0, 0, 1);
      const hopWave = Math.abs(Math.sin(time * 11.0 + phaseOffset * Math.PI * 2));
      hopLift = hopWave * 0.26 * moveStrength;
      sy = 1.0 + (hopWave - 0.36) * 0.17 * moveStrength;
      waddleRoll = Math.sin(time * 11.0 + phaseOffset * Math.PI * 2) * 0.085 * moveStrength;
    } else {
      sy = 1.0 + Math.sin(time * 2.5 + phaseOffset * Math.PI * 2) * 0.022;
    }

    const sxz = 1.0 / Math.sqrt(Math.max(0.55, sy));
    this.bodyGroup.scale.set(sxz, sy, sxz);
    this.bodyGroup.position.set(0, -BALL_MODEL_RADIUS + hopLift, 0);

    // Tilt slightly into local horizontal velocity
    const sinY = Math.sin(this.currentYaw);
    const cosY = Math.cos(this.currentYaw);
    const localForwardVel = unit.vel.x * sinY + unit.vel.z * cosY;
    const localRightVel = unit.vel.x * cosY - unit.vel.z * sinY;

    const pitchTilt = clamp(localForwardVel * 0.032, -0.22, 0.22);
    const rollTilt = clamp(-localRightVel * 0.024, -0.18, 0.18) + waddleRoll;

    this.bodyGroup.rotation.set(pitchTilt, this.currentYaw, rollTilt);

    if (this.flipStart === 'next') this.flipStart = time;
    if (this.flipStart !== null) {
      const turned = (time - this.flipStart) / BACKFLIP_SECONDS;
      if (turned >= 1) {
        this.flipStart = null;
      } else {
        this.bodyGroup.rotation.x -= turned * Math.PI * 2;
        // The body pivots at the feet; shift it so it turns about its own centre, which stays at unit.pos.
        this.bodyGroup.position
          .set(0, BALL_MODEL_RADIUS * sy, 0)
          .applyEuler(this.bodyGroup.rotation)
          .negate();
      }
    }

    // Special idle animations: Israel hypercube counter-rotation & Japan headband tail flutter
    if (this.hypercubeAura) {
      this.hypercubeAura.rotation.y = -time * 0.65;
      this.hypercubeAura.rotation.x = Math.sin(time * 0.45) * 0.22;
      this.hypercubeAura.rotation.z = Math.cos(time * 0.35) * 0.18;
    }
    if (this.headbandTails) {
      this.headbandTails.rotation.y = Math.sin(time * 7.5 + phaseOffset * 6.0) * 0.18;
      this.headbandTails.rotation.x = Math.cos(time * 5.2 + phaseOffset * 6.0) * 0.09;
    }

    // Team ground ring pulse
    const ringScale = isActive ? 1.08 + Math.sin(time * 6.0) * 0.09 : 1.0;
    this.groundRing.scale.set(ringScale, 1, ringScale);
    this.groundRingMat.opacity = (isActive ? 0.92 : 0.52) * clamp(opacity, 0, 1);

    // Floating red active diamond bobbing above active unit
    const showIndicator = isActive && !hideActiveIndicator && !fullyHiddenForFps;
    this.activeIndicator.visible = showIndicator;
    if (showIndicator) {
      this.activeIndicator.position.y =
        this.indicatorBaseY + this.indicatorLift / this.scale + Math.sin(time * 4.8) * 0.22;
      this.activeIndicator.rotation.y = time * 2.2;
    }

    // Poisoned green emissive body tint & floating toxic halo/bubble ring
    const shouldTintPoison = unit.alive && unit.poisoned;
    if (shouldTintPoison !== this.isPoisonTinted) {
      for (const mat of this.bodyEmissiveMaterials) {
        if (shouldTintPoison) {
          mat.emissive.setHex(0x1c5e1c);
          mat.emissiveIntensity = 0.45;
        } else {
          mat.emissive.setHex(0x000000);
          mat.emissiveIntensity = 1.0;
        }
      }
      this.isPoisonTinted = shouldTintPoison;
    }

    const showPoison = shouldTintPoison && !hideActiveIndicator && !fullyHiddenForFps;
    this.poisonIndicator.visible = showPoison;
    if (showPoison) {
      this.poisonIndicator.position.y =
        this.poisonIndicatorBaseY + Math.sin(time * 3.6 + phaseOffset * 6.0) * 0.14;
      const poisonPulse = 0.94 + Math.sin(time * 4.5 + phaseOffset * 6.0) * 0.08;
      this.poisonIndicator.scale.set(poisonPulse, 1, poisonPulse);
      this.poisonIndicator.rotation.y = time * 1.4;
    }

    // Permafrost Shell ice cube & active-turn buff auras (Overcharge + Lunar Boots)
    const showIce = unit.alive && unit.frozen && !hideActiveIndicator && !fullyHiddenForFps;
    this.iceShell.visible = showIce;
    if (showIce) {
      this.iceShell.rotation.y = time * 0.25;
    }

    const showOvercharge =
      unit.alive &&
      isActive &&
      Boolean(activeBuffs?.overcharge) &&
      !hideActiveIndicator &&
      !fullyHiddenForFps;
    this.overchargeAura.visible = showOvercharge;
    if (showOvercharge) {
      const ovPulse = 0.96 + Math.sin(time * 6.5) * 0.1;
      this.overchargeAura.scale.set(ovPulse, 1, ovPulse);
      this.overchargeAura.rotation.y = time * 2.4;
    }

    const showLowg =
      unit.alive &&
      isActive &&
      Boolean(activeBuffs?.lowGravity) &&
      !hideActiveIndicator &&
      !fullyHiddenForFps;
    this.lowgAura.visible = showLowg;
    if (showLowg) {
      this.lowgAura.position.y = -0.95 + Math.sin(time * 4.2) * 0.12;
      this.lowgAura.rotation.y = -time * 1.8;
    }

    // Dynamic white-only eyes
    this.updateEyes(unit.eyeState, time, phaseOffset);

    // Crater-camera opacity fade
    this.applyOpacity(opacity);
  }

  /**
   * Dispose all per-instance geometries and materials cleanly WITHOUT disposing
   * globally cached nation flag CanvasTextures or shared toon gradient maps.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const geom of this.ownedGeometries) {
      geom.dispose();
    }
    this.ownedGeometries.length = 0;

    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.length = 0;
    this.fadeMaterials.length = 0;
    this.bodyEmissiveMaterials.length = 0;
  }

  /** Read-only helper for inspection/debugging. */
  getNationId(): string {
    return this.nationId;
  }

  /** Read-only helper for inspection/debugging. */
  getShape(): NationShape {
    return this.shape;
  }
}
