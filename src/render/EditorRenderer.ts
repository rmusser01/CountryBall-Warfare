import * as THREE from 'three';
import type { ObjectShape } from '../sim/editor/EditorObject';
import type { MirrorKeep } from '../sim/editor/MapMirror';
import { VoxelGrid } from '../sim/voxel/VoxelGrid';
import type { LandPack } from './LandTiles';
import { VoxelMesher } from './VoxelMesher';
import type { FortPlacementPreview, SpawnPinStatus } from '../sim/editor/EditorSession';
import type { FortValidationReport } from '../sim/editor/FortSlotGraph';
import { isHillTool } from '../sim/editor/VoxelBrush';
import type { BrushShape, EditorToolId } from '../sim/editor/VoxelBrush';
import {
  TEAM_COLORS,
  VoxelMaterial,
  type CustomSpawnPin,
  type FortSlotDef,
  type BiomeId,
  type Vec3,
} from '../sim/game/Types';

const ANY_TEAM_HEX = '#fbbf24';
const INVALID_PIN_HEX = '#ef4444';
const NEUTRAL_FORT_HEX = '#facc15';
const BRIDGE_CYAN_HEX = '#22d3ee';
const VALID_GHOST_HEX = '#22c55e';
const LAND_LINK_HEX = '#e2e8f0';
const BRIDGE_ARC_SEGMENTS = 16;

const MATERIAL_CURSOR_COLORS: Record<VoxelMaterial, { fill: string; wire: string }> = {
  [VoxelMaterial.AIR]: { fill: '#94a3b8', wire: '#e2e8f0' },
  [VoxelMaterial.GRASS]: { fill: '#5eb842', wire: '#bbf7d0' },
  [VoxelMaterial.DIRT]: { fill: '#9a6b42', wire: '#fed7aa' },
  [VoxelMaterial.ROCK]: { fill: '#7b848e', wire: '#e2e8f0' },
  [VoxelMaterial.SAND]: { fill: '#e6cc86', wire: '#fef08a' },
  [VoxelMaterial.SNOW]: { fill: '#edf4fa', wire: '#ffffff' },
  [VoxelMaterial.CHARRED]: { fill: '#4a4448', wire: '#cbd5e1' },
  [VoxelMaterial.BEDROCK]: { fill: '#525c68', wire: '#cbd5e1' },
  [VoxelMaterial.STEEL]: { fill: '#8fa3b8', wire: '#e2e8f0' },
  [VoxelMaterial.BRICK]: { fill: '#b5543f', wire: '#e2e8f0' },
  [VoxelMaterial.CONCRETE]: { fill: '#b9bcc0', wire: '#334155' },
  [VoxelMaterial.GLASS]: { fill: '#9fd0e8', wire: '#0f172a' },
  [VoxelMaterial.WOOD]: { fill: '#a9743f', wire: '#f8fafc' },
  [VoxelMaterial.ICE]: { fill: '#8bdcf8', wire: '#0f172a' },
  [VoxelMaterial.OIL]: { fill: '#4b3288', wire: '#e2e8f0' },
};

interface BrushShapeRig {
  group: THREE.Group;
  fillGeo: THREE.BufferGeometry;
  wireGeo: THREE.WireframeGeometry;
}

interface SpawnPinVisual {
  root: THREE.Group;
  ringMesh: THREE.Mesh;
  flagMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  flagMat: THREE.MeshStandardMaterial;
  phaseOffset: number;
}

interface FortKeepVisual {
  isKeep: true;
  root: THREE.Group;
  fillMesh: THREE.Mesh;
  wireLines: THREE.LineSegments;
  flagMesh: THREE.Mesh;
  fillMat: THREE.MeshBasicMaterial;
  wireMat: THREE.LineBasicMaterial;
  flagMat: THREE.MeshStandardMaterial;
  phaseOffset: number;
}

interface FortBuildSlotVisual {
  isKeep: false;
  root: THREE.Group;
  ringMesh: THREE.Mesh;
  innerMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
  phaseOffset: number;
}

type FortMarkerVisual = FortKeepVisual | FortBuildSlotVisual;

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) * 0.006283185;
}

function createPennantGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    0.06, 2.96, 0.0,
    0.06, 2.04, 0.0,
    1.55, 2.50, 0.0,
  ]);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.computeVertexNormals();
  return geo;
}

function createKeepBannerGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    0.12, 9.45, 0.0,
    0.12, 7.35, 0.0,
    2.95, 8.40, 0.0,
  ]);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.computeVertexNormals();
  return geo;
}

function writeArcPoints(
  out: Float32Array,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  segments: number,
): void {
  const dist = Math.hypot(bx - ax, bz - az);
  const arcLift = Math.min(7.5, Math.max(2.4, dist * 0.18));
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    const baseY = ay + (by - ay) * t;
    const parabola = 4 * t * (1 - t);
    const y = baseY + arcLift * parabola;
    const off = i * 3;
    out[off] = x;
    out[off + 1] = y;
    out[off + 2] = z;
  }
}

/**
 * Renders 3D Level Editor visuals inside the shared DioramaScene:
 * 1. Translucent + wireframe ghost brush cursor supporting sphere, cube, cylinder,
 *    flattened disc, and directional tunnel elongation.
 * 2. Color-coded Spawn Pin flags (Team 1–4, Any-Team amber, hovered ring emphasis,
 *    and pulsing red warnings for invalid/submerged/blocked pins).
 *
 * Enforces strict GPU disposal for all shared and per-pin geometries/materials.
 */
export class EditorRenderer {
  readonly group = new THREE.Group();

  private readonly brushGroup = new THREE.Group();
  private readonly blockCursorGroup = new THREE.Group();
  private readonly blockBreakWire: THREE.LineSegments;
  private readonly blockPlaceGroup = new THREE.Group();
  private readonly spawnPinsGroup = new THREE.Group();
  private readonly fortMarkersGroup = new THREE.Group();
  // Box tool preview: a unit cube scaled to the cells it will fill
  private readonly boxPreviewGroup = new THREE.Group();
  private readonly boxPreviewGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly boxPreviewWireGeo = new THREE.EdgesGeometry(this.boxPreviewGeo);
  private readonly boxPreviewFillMat = new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.25, depthWrite: false });
  private readonly boxPreviewWireMat = new THREE.LineBasicMaterial({ color: '#fde68a', depthTest: false });
  // The picked saved object, meshed like terrain and drawn see-through
  private readonly objectMesher = new VoxelMesher();
  private objectShape: ObjectShape | null = null;
  // Map mirror: a low wall down the middle and a tint over the half to be replaced
  private readonly mirrorGuideGroup = new THREE.Group();
  private readonly mirrorLineMat = new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.6, depthTest: false, depthWrite: false });
  private readonly mirrorHalfMat = new THREE.MeshBasicMaterial({ color: '#f87171', transparent: true, opacity: 0.25, depthTest: false, depthWrite: false });
  private readonly mirrorLine = new THREE.Mesh(this.boxPreviewGeo, this.mirrorLineMat);
  private readonly mirrorHalf = new THREE.Mesh(this.boxPreviewGeo, this.mirrorHalfMat);
  // Centre line: a ribbon laid over the ground where the map mirrors
  private readonly centreLineMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide });
  private readonly centreLine = new THREE.Mesh(new THREE.BufferGeometry(), this.centreLineMat);
  private centreLineRows = '';
  private readonly fortSlotsSubGroup = new THREE.Group();
  private readonly fortLinksSubGroup = new THREE.Group();
  private readonly fortHoverGroup = new THREE.Group();

  private readonly brushFillMat: THREE.MeshBasicMaterial;
  private readonly brushWireMat: THREE.LineBasicMaterial;
  private readonly blockBreakWireGeo: THREE.EdgesGeometry;
  private readonly blockBreakWireMat: THREE.LineBasicMaterial;
  private readonly blockPlaceFillGeo: THREE.BoxGeometry;
  private readonly blockPlaceWireGeo: THREE.EdgesGeometry;
  private readonly blockPlaceFillMat: THREE.MeshBasicMaterial;
  private readonly blockPlaceWireMat: THREE.LineBasicMaterial;
  private readonly brushRigs: Record<BrushShape, BrushShapeRig>;

  private readonly pinRingGeo: THREE.RingGeometry;
  private readonly pinPoleGeo: THREE.CylinderGeometry;
  private readonly pinFinialGeo: THREE.SphereGeometry;
  private readonly pinFlagGeo: THREE.BufferGeometry;
  private readonly pinPoleMat: THREE.MeshStandardMaterial;

  // Shared Fort authoring geometries & hover preview meshes
  private readonly keepBoxGeo: THREE.BoxGeometry;
  private readonly keepWireGeo: THREE.EdgesGeometry;
  private readonly keepPoleGeo: THREE.CylinderGeometry;
  private readonly keepBannerGeo: THREE.BufferGeometry;
  private readonly slotPadOuterGeo: THREE.RingGeometry;
  private readonly slotPadInnerGeo: THREE.RingGeometry;

  private readonly fortHoverFillMat: THREE.MeshBasicMaterial;
  private readonly fortHoverWireMat: THREE.LineBasicMaterial;
  private readonly fortHoverRingMat: THREE.MeshBasicMaterial;
  private readonly fortHoverKeepPrimary = new THREE.Group();
  private readonly fortHoverKeepMirror = new THREE.Group();
  private readonly fortHoverSlotPrimary = new THREE.Group();
  private readonly fortHoverSlotMirror = new THREE.Group();
  private readonly bridgeRubberBandGeo: THREE.BufferGeometry;
  private readonly bridgeRubberBandMat: THREE.LineDashedMaterial;
  private readonly bridgeRubberBandLine: THREE.Line;

  private readonly pinVisuals = new Map<string, SpawnPinVisual>();
  private readonly activePinIds = new Set<string>();
  private readonly fortVisuals = new Map<string, FortMarkerVisual>();
  private readonly activeFortIds = new Set<string>();
  private fortLinkDisposables: Array<{ dispose(): void }> = [];
  private lastFortLinksVersion = -1;
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly tmpDir = new THREE.Vector3();
  private disposed = false;

  constructor() {
    this.group.name = 'editor-visuals';
    this.group.visible = false;

    // Ghost brush cursor shared materials
    this.brushFillMat = new THREE.MeshBasicMaterial({
      color: '#5eb842',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.brushWireMat = new THREE.LineBasicMaterial({
      color: '#bbf7d0',
      transparent: true,
      opacity: 0.88,
    });

    this.brushGroup.name = 'editor-brush-cursor';
    this.brushGroup.visible = false;

    this.brushRigs = {
      sphere: this.createBrushShapeRig('sphere', new THREE.SphereGeometry(1, 18, 12)),
      cube: this.createBrushShapeRig('cube', new THREE.BoxGeometry(2, 2, 2)),
      cylinder: this.createBrushShapeRig('cylinder', new THREE.CylinderGeometry(1, 1, 2, 18)),
    };
    this.group.add(this.brushGroup);

    // 1×1 Minecraft Creative block selection wireframe + adjacent placement ghost
    this.blockCursorGroup.name = 'editor-block-cursor';
    this.blockCursorGroup.visible = false;

    const unitBreakBox = new THREE.BoxGeometry(1.03, 1.03, 1.03);
    this.blockBreakWireGeo = new THREE.EdgesGeometry(unitBreakBox);
    unitBreakBox.dispose();
    this.blockBreakWireMat = new THREE.LineBasicMaterial({
      color: '#111827',
      transparent: true,
      opacity: 0.92,
    });
    this.blockBreakWire = new THREE.LineSegments(this.blockBreakWireGeo, this.blockBreakWireMat);
    this.blockBreakWire.name = 'editor-block-break';
    this.blockBreakWire.renderOrder = 12;
    this.blockCursorGroup.add(this.blockBreakWire);

    this.blockPlaceFillGeo = new THREE.BoxGeometry(0.98, 0.98, 0.98);
    this.blockPlaceWireGeo = new THREE.EdgesGeometry(this.blockPlaceFillGeo);
    this.blockPlaceFillMat = new THREE.MeshBasicMaterial({
      color: '#5eb842',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.blockPlaceWireMat = new THREE.LineBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.75,
    });
    this.blockPlaceGroup.name = 'editor-block-place';
    const placeFillMesh = new THREE.Mesh(this.blockPlaceFillGeo, this.blockPlaceFillMat);
    placeFillMesh.renderOrder = 10;
    const placeWireLines = new THREE.LineSegments(this.blockPlaceWireGeo, this.blockPlaceWireMat);
    placeWireLines.renderOrder = 11;
    this.blockPlaceGroup.add(placeFillMesh, placeWireLines);
    this.blockCursorGroup.add(this.blockPlaceGroup);
    this.group.add(this.blockCursorGroup);

    this.boxPreviewGroup.name = 'editor-box-preview';
    this.boxPreviewGroup.visible = false;
    this.boxPreviewGroup.add(
      new THREE.Mesh(this.boxPreviewGeo, this.boxPreviewFillMat),
      new THREE.LineSegments(this.boxPreviewWireGeo, this.boxPreviewWireMat),
    );
    this.group.add(this.boxPreviewGroup);

    const ghost = this.objectMesher.getMaterial();
    ghost.transparent = true;
    ghost.opacity = 0.55;
    ghost.depthWrite = false;
    this.objectMesher.group.name = 'editor-object-preview';
    this.objectMesher.group.visible = false;
    this.group.add(this.objectMesher.group);

    this.mirrorGuideGroup.name = 'editor-mirror-guide';
    this.mirrorGuideGroup.visible = false;
    this.mirrorLine.name = 'editor-mirror-line';
    this.mirrorHalf.name = 'editor-mirror-half';
    this.mirrorGuideGroup.add(this.mirrorLine, this.mirrorHalf);
    this.group.add(this.mirrorGuideGroup);

    this.centreLine.name = 'editor-centre-line';
    this.centreLine.visible = false;
    this.centreLine.frustumCulled = false; // its shape changes with the ground
    this.centreLine.renderOrder = 5; // over the see-through water
    this.group.add(this.centreLine);

    // Spawn pin shared geometries & metallic pole material
    this.pinRingGeo = new THREE.RingGeometry(0.65, 1.05, 24);
    this.pinRingGeo.rotateX(-Math.PI / 2);

    this.pinPoleGeo = new THREE.CylinderGeometry(0.08, 0.1, 3.0, 10);
    this.pinPoleGeo.translate(0, 1.5, 0);

    this.pinFinialGeo = new THREE.SphereGeometry(0.15, 10, 8);
    this.pinFlagGeo = createPennantGeometry();

    this.pinPoleMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.42,
      metalness: 0.45,
    });

    this.spawnPinsGroup.name = 'editor-spawn-pins';
    this.group.add(this.spawnPinsGroup);

    // Fort authoring shared geometries (13×13×7 Keep box + banner, 7×7 octagonal Build Slot pad)
    this.keepBoxGeo = new THREE.BoxGeometry(13, 7, 13);
    this.keepBoxGeo.translate(0, 3.5, 0);
    this.keepWireGeo = new THREE.EdgesGeometry(this.keepBoxGeo);

    this.keepPoleGeo = new THREE.CylinderGeometry(0.14, 0.18, 9.5, 10);
    this.keepPoleGeo.translate(0, 4.75, 0);
    this.keepBannerGeo = createKeepBannerGeometry();

    this.slotPadOuterGeo = new THREE.RingGeometry(2.65, 3.5, 8);
    this.slotPadOuterGeo.rotateZ(Math.PI / 8);
    this.slotPadOuterGeo.rotateX(-Math.PI / 2);

    this.slotPadInnerGeo = new THREE.RingGeometry(0.75, 2.55, 8);
    this.slotPadInnerGeo.rotateZ(Math.PI / 8);
    this.slotPadInnerGeo.rotateX(-Math.PI / 2);

    this.fortMarkersGroup.name = 'editor-fort-markers';
    this.fortSlotsSubGroup.name = 'editor-fort-slots';
    this.fortLinksSubGroup.name = 'editor-fort-links';
    this.fortHoverGroup.name = 'editor-fort-hover';
    this.fortHoverGroup.visible = false;
    this.fortMarkersGroup.add(this.fortSlotsSubGroup, this.fortLinksSubGroup, this.fortHoverGroup);
    this.group.add(this.fortMarkersGroup);

    // Fort hover & Mirror-X ghost rigs
    this.fortHoverFillMat = new THREE.MeshBasicMaterial({
      color: VALID_GHOST_HEX,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.fortHoverWireMat = new THREE.LineBasicMaterial({
      color: VALID_GHOST_HEX,
      transparent: true,
      opacity: 0.92,
    });
    this.fortHoverRingMat = new THREE.MeshBasicMaterial({
      color: VALID_GHOST_HEX,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.populateHoverKeepRig(this.fortHoverKeepPrimary, 'fort-hover-keep-primary');
    this.populateHoverKeepRig(this.fortHoverKeepMirror, 'fort-hover-keep-mirror');
    this.populateHoverSlotRig(this.fortHoverSlotPrimary, 'fort-hover-slot-primary');
    this.populateHoverSlotRig(this.fortHoverSlotMirror, 'fort-hover-slot-mirror');
    this.fortHoverGroup.add(
      this.fortHoverKeepPrimary,
      this.fortHoverKeepMirror,
      this.fortHoverSlotPrimary,
      this.fortHoverSlotMirror,
    );

    // Live bridge rubber-band dashed cyan arc
    this.bridgeRubberBandGeo = new THREE.BufferGeometry();
    this.bridgeRubberBandGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((BRIDGE_ARC_SEGMENTS + 1) * 3), 3),
    );
    this.bridgeRubberBandMat = new THREE.LineDashedMaterial({
      color: BRIDGE_CYAN_HEX,
      dashSize: 1.2,
      gapSize: 0.65,
      transparent: true,
      opacity: 0.95,
    });
    this.bridgeRubberBandLine = new THREE.Line(this.bridgeRubberBandGeo, this.bridgeRubberBandMat);
    this.bridgeRubberBandLine.name = 'fort-hover-bridge-rubberband';
    this.bridgeRubberBandLine.visible = false;
    this.bridgeRubberBandLine.renderOrder = 15;
    this.fortHoverGroup.add(this.bridgeRubberBandLine);
  }

  private populateHoverKeepRig(target: THREE.Group, name: string): void {
    target.name = name;
    target.visible = false;
    const fill = new THREE.Mesh(this.keepBoxGeo, this.fortHoverFillMat);
    fill.renderOrder = 10;
    const wire = new THREE.LineSegments(this.keepWireGeo, this.fortHoverWireMat);
    wire.renderOrder = 11;
    target.add(fill, wire);
  }

  private populateHoverSlotRig(target: THREE.Group, name: string): void {
    target.name = name;
    target.visible = false;
    const outer = new THREE.Mesh(this.slotPadOuterGeo, this.fortHoverRingMat);
    outer.position.y = 0.18;
    outer.renderOrder = 11;
    const inner = new THREE.Mesh(this.slotPadInnerGeo, this.fortHoverFillMat);
    inner.position.y = 0.16;
    inner.renderOrder = 10;
    target.add(outer, inner);
  }

  private createBrushShapeRig(name: BrushShape, fillGeo: THREE.BufferGeometry): BrushShapeRig {
    const wireGeo = new THREE.WireframeGeometry(fillGeo);
    const subGroup = new THREE.Group();
    subGroup.name = `editor-brush-${name}`;
    subGroup.visible = false;

    const fillMesh = new THREE.Mesh(fillGeo, this.brushFillMat);
    fillMesh.renderOrder = 10;
    subGroup.add(fillMesh);

    const wireLines = new THREE.LineSegments(wireGeo, this.brushWireMat);
    wireLines.renderOrder = 11;
    subGroup.add(wireLines);

    this.brushGroup.add(subGroup);
    return { group: subGroup, fillGeo, wireGeo };
  }

  /** Shows or hides all 3D editor overlays. */
  setVisible(visible: boolean): void {
    if (this.disposed) return;
    this.group.visible = visible;
  }

  /** Shows the cells a box release would fill; null hides it. */
  updateBoxPreview(range: { min: Vec3; max: Vec3 } | null): void {
    this.boxPreviewGroup.visible = !this.disposed && range !== null;
    if (!range) return;
    const { min, max } = range;
    this.boxPreviewGroup.scale.set(max.x - min.x + 1, max.y - min.y + 1, max.z - min.z + 1);
    this.boxPreviewGroup.position.set((min.x + max.x + 1) / 2, (min.y + max.y + 1) / 2, (min.z + max.z + 1) / 2);
  }

  /** The picked object is drawn in the same textures as the land. */
  setLandPack(pack: LandPack): void {
    this.objectMesher.setPack(pack);
  }

  /** Shows a saved object where a stamp would put it, red when `overlaps`; re-meshes only for a different shape. */
  updateObjectPreview(shape: ObjectShape | null, origin: Vec3 | null, biome: BiomeId, overlaps = false): void {
    const preview = this.objectMesher.group;
    preview.visible = !this.disposed && shape !== null && origin !== null;
    if (this.disposed || !shape || !origin) return;
    preview.position.set(origin.x, origin.y, origin.z);
    this.objectMesher.getMaterial().color.set(overlaps ? '#ff4d4d' : '#ffffff');
    if (shape === this.objectShape && biome === this.objectMesher.getBiome()) return;
    this.objectShape = shape;
    this.objectMesher.setBiome(biome);
    const grid = new VoxelGrid(shape.w, shape.h, shape.d);
    grid.rawData().set(shape.voxels);
    grid.markAllDirty();
    this.objectMesher.syncDirtyChunks(grid);
    for (const mesh of preview.children) mesh.castShadow = false;
  }

  /** The middle line of a map mirror, and the half about to be replaced; null hides both. */
  updateMirrorGuide(
    guide: { sizeX: number; sizeZ: number; y: number; replace: MirrorKeep | null } | null,
  ): void {
    this.mirrorGuideGroup.visible = !this.disposed && guide !== null;
    if (!guide) return;
    const { sizeX, sizeZ, y, replace } = guide;
    this.mirrorLine.scale.set(0.5, 8, sizeZ);
    this.mirrorLine.position.set(sizeX / 2, y + 4, sizeZ / 2);
    this.mirrorHalf.visible = replace !== null;
    this.mirrorHalf.scale.set(sizeX / 2, 0.2, sizeZ);
    this.mirrorHalf.position.set(replace === 'low' ? sizeX / 4 : (sizeX * 3) / 4, y, sizeZ / 2);
  }

  /** The line the map mirrors across, laid over the ground and the water; null hides it. */
  updateCentreLine(grid: VoxelGrid | null, waterLevel = 0): void {
    this.centreLine.visible = !this.disposed && grid !== null;
    if (!grid || this.disposed) return;
    const { sizeX, sizeY, sizeZ, strip } = grid;
    const mid = sizeX / 2;
    const rows: Array<[y: number, z: number]> = [];
    if (strip) {
      rows.push([0, sizeZ + 0.06], [sizeY, sizeZ + 0.06]); // upright on the face the camera sees
    } else {
      for (let z = 0; z < sizeZ; z++) {
        const top = Math.max(grid.getSurfaceY(mid - 1, z), grid.getSurfaceY(mid, z)) + 1;
        const y = top > waterLevel ? top + 0.06 : waterLevel + 0.3; // clear of the waves
        rows.push([y, z], [y, z + 1]);
      }
    }
    const key = `${sizeX}:${rows.join(';')}`;
    if (key === this.centreLineRows) return;
    this.centreLineRows = key;
    const index: number[] = [];
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.centreLine.geometry.dispose();
    this.centreLine.geometry = new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute(rows.flatMap(([y, z]) => [mid - 0.3, y, z, mid + 0.3, y, z]), 3))
      .setIndex(index);
  }

  /**
   * Renders the crisp 1×1 Minecraft block selection wireframe (`breakVoxel`) and adjacent
   * placement preview cube (`placeVoxel`). Automatically hides the multi-voxel brush cursor.
   */
  updateBlockCursor(
    visible: boolean,
    breakVoxel: Vec3 | null,
    placeVoxel: Vec3 | null,
    material: VoxelMaterial,
  ): void {
    if (this.disposed || !visible || (!breakVoxel && !placeVoxel)) {
      this.blockCursorGroup.visible = false;
      return;
    }

    this.brushGroup.visible = false;
    this.blockCursorGroup.visible = true;

    if (breakVoxel) {
      this.blockBreakWire.visible = true;
      this.blockBreakWire.position.set(
        Math.floor(breakVoxel.x) + 0.5,
        Math.floor(breakVoxel.y) + 0.5,
        Math.floor(breakVoxel.z) + 0.5,
      );
    } else {
      this.blockBreakWire.visible = false;
    }

    if (placeVoxel) {
      const matTint = MATERIAL_CURSOR_COLORS[material] ?? MATERIAL_CURSOR_COLORS[VoxelMaterial.GRASS];
      this.blockPlaceFillMat.color.set(matTint.fill);
      this.blockPlaceWireMat.color.set(matTint.wire);
      this.blockPlaceGroup.visible = true;
      this.blockPlaceGroup.position.set(
        Math.floor(placeVoxel.x) + 0.5,
        Math.floor(placeVoxel.y) + 0.5,
        Math.floor(placeVoxel.z) + 0.5,
      );
    } else {
      this.blockPlaceGroup.visible = false;
    }
  }

  /**
   * Positions, scales, orients, and tints the ghost 3D brush cursor.
   * For the `tunnel` tool, elongates a cylinder along `tunnelDir` matching `radius * 2.5`.
   */
  updateBrushCursor(
    visible: boolean,
    pos: Vec3 | null,
    shape: BrushShape,
    radius: number,
    tool: EditorToolId,
    material: VoxelMaterial,
    tunnelDir?: Vec3 | null,
  ): void {
    if (this.disposed) {
      this.brushGroup.visible = false;
      this.blockCursorGroup.visible = false;
      return;
    }

    this.blockCursorGroup.visible = false;

    if (
      !visible ||
      !pos ||
      tool === 'fort_keep' ||
      tool === 'fort_slot' ||
      tool === 'fort_bridge'
    ) {
      this.brushGroup.visible = false;
      return;
    }

    const r = Math.max(0.25, Number.isFinite(radius) ? radius : 1);
    this.brushGroup.visible = true;

    // Color-code cursor by tool (and selected voxel material for Add / Paint)
    const matTint = MATERIAL_CURSOR_COLORS[material] ?? MATERIAL_CURSOR_COLORS[VoxelMaterial.GRASS];
    switch (tool) {
      case 'add':
        this.brushFillMat.color.set(matTint.fill);
        this.brushWireMat.color.set(matTint.wire);
        break;
      case 'paint':
        this.brushFillMat.color.set(matTint.fill);
        this.brushWireMat.color.set('#7dd3fc');
        break;
      case 'carve':
        this.brushFillMat.color.set('#ef4444');
        this.brushWireMat.color.set('#fecaca');
        break;
      case 'tunnel':
        this.brushFillMat.color.set('#f97316');
        this.brushWireMat.color.set('#fed7aa');
        break;
      case 'raise':
        this.brushFillMat.color.set('#22c55e');
        this.brushWireMat.color.set('#bbf7d0');
        break;
      case 'lower':
        this.brushFillMat.color.set('#ef4444');
        this.brushWireMat.color.set('#fecaca');
        break;
      case 'smooth':
        this.brushFillMat.color.set('#facc15');
        this.brushWireMat.color.set('#fef08a');
        break;
      case 'flatten':
        this.brushFillMat.color.set('#38bdf8');
        this.brushWireMat.color.set('#bae6fd');
        break;
      case 'spawn':
        this.brushFillMat.color.set(ANY_TEAM_HEX);
        this.brushWireMat.color.set('#fef08a');
        break;
    }

    const effectiveShape: BrushShape =
      tool === 'tunnel' || tool === 'spawn'
        ? 'cylinder'
        : isHillTool(tool)
          ? shape === 'cube'
            ? 'cube'
            : 'cylinder'
          : shape;

    this.brushRigs.sphere.group.visible = effectiveShape === 'sphere';
    this.brushRigs.cube.group.visible = effectiveShape === 'cube';
    this.brushRigs.cylinder.group.visible = effectiveShape === 'cylinder';

    if (tool === 'tunnel') {
      const hasDir =
        tunnelDir !== null &&
        tunnelDir !== undefined &&
        Math.hypot(tunnelDir.x, tunnelDir.y, tunnelDir.z) > 1e-5;
      const length = r * 2.5;
      if (hasDir && tunnelDir) {
        this.tmpDir.set(tunnelDir.x, tunnelDir.y, tunnelDir.z).normalize();
        const halfLen = length * 0.5;
        this.brushGroup.position.set(
          pos.x + this.tmpDir.x * halfLen,
          pos.y + this.tmpDir.y * halfLen,
          pos.z + this.tmpDir.z * halfLen,
        );
        this.brushGroup.quaternion.setFromUnitVectors(this.upAxis, this.tmpDir);
        this.brushGroup.scale.set(r, halfLen, r);
      } else {
        this.brushGroup.position.set(pos.x, pos.y, pos.z);
        this.brushGroup.quaternion.identity();
        this.brushGroup.scale.set(r, length * 0.5, r);
      }
      return;
    }

    this.brushGroup.quaternion.identity();
    if (tool === 'flatten') {
      this.brushGroup.position.set(pos.x, pos.y, pos.z);
      this.brushGroup.scale.set(r, Math.max(0.35, Math.min(0.6, r * 0.2)), r);
    } else if (isHillTool(tool)) {
      // Column of height 2r standing on the ground (rigs are centred, 2 units tall at scale 1).
      this.brushGroup.position.set(pos.x, pos.y + r, pos.z);
      this.brushGroup.scale.set(r, r, r);
    } else if (tool === 'spawn') {
      this.brushGroup.position.set(pos.x, pos.y + 0.35, pos.z);
      this.brushGroup.scale.set(0.85, 0.35, 0.85);
    } else {
      this.brushGroup.position.set(pos.x, pos.y, pos.z);
      this.brushGroup.scale.set(r, r, r);
    }
  }

  /**
   * Synchronizes 3D Spawn Pin flags with the session's pins, reusing existing groups by ID,
   * removing & disposing stale per-pin materials, and animating hover/invalid states.
   */
  syncSpawnPins(
    spawns: readonly CustomSpawnPin[],
    validate: (pin: CustomSpawnPin) => SpawnPinStatus,
    hoveredPinId: string | null,
    time: number,
    eye?: { x: number; y: number; z: number },
  ): void {
    if (this.disposed) return;

    this.activePinIds.clear();

    for (let i = 0; i < spawns.length; i++) {
      const pin = spawns[i];
      this.activePinIds.add(pin.id);

      let visual = this.pinVisuals.get(pin.id);
      if (!visual) {
        visual = this.createPinVisual(pin.id);
        this.pinVisuals.set(pin.id, visual);
        this.spawnPinsGroup.add(visual.root);
      }

      visual.root.position.set(pin.x, pin.y, pin.z);
      // Grow with distance so a pin stays readable over the whole board
      const away = eye ? Math.hypot(eye.x - pin.x, eye.y - pin.y, eye.z - pin.z) : 0;
      visual.root.scale.setScalar(Math.min(4, Math.max(1, away / 80)));

      const status = validate(pin);
      const isInvalid = status !== 'valid';
      const isHovered = hoveredPinId !== null && pin.id === hoveredPinId;
      const baseHex =
        pin.teamIndex !== null && pin.teamIndex >= 0 && pin.teamIndex < TEAM_COLORS.length
          ? TEAM_COLORS[pin.teamIndex]
          : ANY_TEAM_HEX;

      if (isInvalid) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 7.5);
        visual.flagMat.color.set(INVALID_PIN_HEX);
        visual.flagMat.emissive.set(INVALID_PIN_HEX);
        visual.flagMat.emissiveIntensity = 0.25 + pulse * 0.65;
        visual.ringMat.color.set(INVALID_PIN_HEX);
        visual.ringMat.opacity = 0.55 + pulse * 0.42;
        const ringScale = (isHovered ? 1.45 : 1.05) + pulse * 0.14;
        visual.ringMesh.scale.set(ringScale, ringScale, ringScale);
      } else {
        visual.flagMat.color.set(baseHex);
        visual.flagMat.emissive.set(baseHex);
        visual.flagMat.emissiveIntensity = isHovered ? 0.35 : 0.1;
        visual.ringMat.color.set(baseHex);
        visual.ringMat.opacity = isHovered ? 0.95 : 0.72;
        const ringScale = isHovered ? 1.45 : 1.0;
        visual.ringMesh.scale.set(ringScale, ringScale, ringScale);
      }

      visual.flagMesh.rotation.y = Math.sin(time * 3.0 + visual.phaseOffset) * 0.12;
    }

    for (const [id, visual] of this.pinVisuals) {
      if (!this.activePinIds.has(id)) {
        this.spawnPinsGroup.remove(visual.root);
        visual.ringMat.dispose();
        visual.flagMat.dispose();
        this.pinVisuals.delete(id);
      }
    }
  }

  /**
   * The pin drawn under this screen point (flag, pole or ring), or null. `maxDistance` is the
   * terrain hit there, so a pin hidden behind a hill is not picked.
   */
  pickSpawnPin(
    camera: THREE.Camera,
    ndcX: number,
    ndcY: number,
    maxDistance = Infinity,
  ): string | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
    this.spawnPinsGroup.updateMatrixWorld(true);
    const hit = ray.intersectObject(this.spawnPinsGroup, true)[0];
    if (!hit || hit.distance > maxDistance) return null;
    for (const [id, visual] of this.pinVisuals) {
      for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
        if (o === visual.root) return id;
      }
    }
    return null;
  }

  private createPinVisual(id: string): SpawnPinVisual {
    const root = new THREE.Group();
    root.name = `spawn-pin-${id}`;

    const ringMat = new THREE.MeshBasicMaterial({
      color: ANY_TEAM_HEX,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const flagMat = new THREE.MeshStandardMaterial({
      color: ANY_TEAM_HEX,
      emissive: ANY_TEAM_HEX,
      emissiveIntensity: 0.1,
      roughness: 0.45,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });

    const ringMesh = new THREE.Mesh(this.pinRingGeo, ringMat);
    ringMesh.name = 'spawn-pin-ring';
    ringMesh.position.y = 0.08;
    ringMesh.renderOrder = 6;
    root.add(ringMesh);

    const poleMesh = new THREE.Mesh(this.pinPoleGeo, this.pinPoleMat);
    poleMesh.name = 'spawn-pin-pole';
    poleMesh.castShadow = true;
    root.add(poleMesh);

    const finialMesh = new THREE.Mesh(this.pinFinialGeo, flagMat);
    finialMesh.name = 'spawn-pin-finial';
    finialMesh.position.y = 3.05;
    root.add(finialMesh);

    const flagMesh = new THREE.Mesh(this.pinFlagGeo, flagMat);
    flagMesh.name = 'spawn-pin-flag';
    flagMesh.castShadow = true;
    root.add(flagMesh);

    return {
      root,
      ringMesh,
      flagMesh,
      ringMat,
      flagMat,
      phaseOffset: hashString(id),
    };
  }

  /**
   * Synchronizes 3D Fort Keep (`13×13×7` ghost + banner) and Build Slot (`7×7` octagonal pad)
   * markers, and rebuilds territory graph link lines ONLY when `version` changes.
   */
  syncFortMarkers(
    slots: readonly FortSlotDef[],
    version: number,
    validation: FortValidationReport,
    selectedBridgeSourceId: string | null,
    time: number,
  ): void {
    if (this.disposed) return;

    this.activeFortIds.clear();

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      this.activeFortIds.add(slot.id);

      let visual = this.fortVisuals.get(slot.id);
      if (visual && visual.isKeep !== slot.isKeep) {
        this.disposeFortVisual(slot.id, visual);
        visual = undefined;
      }
      if (!visual) {
        visual = slot.isKeep
          ? this.createKeepVisual(slot.id)
          : this.createBuildSlotVisual(slot.id);
        this.fortVisuals.set(slot.id, visual);
        this.fortSlotsSubGroup.add(visual.root);
      }

      visual.root.position.set(slot.x + 0.5, slot.y, slot.z + 0.5);

      const status = validation.slotStatuses.get(slot.id) ?? 'valid';
      const isInvalid = status !== 'valid';
      const isSelectedBridge = selectedBridgeSourceId !== null && slot.id === selectedBridgeSourceId;
      const teamHex =
        slot.ownerTeamIndex !== null &&
        slot.ownerTeamIndex >= 0 &&
        slot.ownerTeamIndex < TEAM_COLORS.length
          ? TEAM_COLORS[slot.ownerTeamIndex]
          : NEUTRAL_FORT_HEX;

      if (visual.isKeep) {
        if (isInvalid) {
          const pulse = 0.5 + 0.5 * Math.sin(time * 7.5);
          visual.fillMat.color.set(INVALID_PIN_HEX);
          visual.fillMat.opacity = 0.2 + pulse * 0.24;
          visual.wireMat.color.set(INVALID_PIN_HEX);
          visual.flagMat.color.set(INVALID_PIN_HEX);
          visual.flagMat.emissive.set(INVALID_PIN_HEX);
          visual.flagMat.emissiveIntensity = 0.3 + pulse * 0.6;
        } else {
          visual.fillMat.color.set(teamHex);
          visual.fillMat.opacity = 0.2;
          visual.wireMat.color.set(teamHex);
          visual.flagMat.color.set(teamHex);
          visual.flagMat.emissive.set(teamHex);
          visual.flagMat.emissiveIntensity = 0.14;
        }
        visual.flagMesh.rotation.y = Math.sin(time * 2.6 + visual.phaseOffset) * 0.12;
      } else {
        if (isSelectedBridge) {
          const pulse = 0.5 + 0.5 * Math.sin(time * 6.0);
          visual.ringMat.color.set(BRIDGE_CYAN_HEX);
          visual.ringMat.opacity = 0.85 + pulse * 0.15;
          visual.innerMat.color.set(BRIDGE_CYAN_HEX);
          visual.innerMat.opacity = 0.26 + pulse * 0.16;
          const s = 1.06 + pulse * 0.08;
          visual.ringMesh.scale.set(s, 1, s);
        } else if (isInvalid) {
          const pulse = 0.5 + 0.5 * Math.sin(time * 7.5);
          visual.ringMat.color.set(INVALID_PIN_HEX);
          visual.ringMat.opacity = 0.55 + pulse * 0.4;
          visual.innerMat.color.set(INVALID_PIN_HEX);
          visual.innerMat.opacity = 0.16 + pulse * 0.2;
          const s = 1.0 + pulse * 0.08;
          visual.ringMesh.scale.set(s, 1, s);
        } else {
          visual.ringMat.color.set(teamHex);
          visual.ringMat.opacity = 0.86;
          visual.innerMat.color.set(teamHex);
          visual.innerMat.opacity = 0.2;
          visual.ringMesh.scale.set(1, 1, 1);
        }
      }
    }

    for (const [id, visual] of this.fortVisuals) {
      if (!this.activeFortIds.has(id)) {
        this.disposeFortVisual(id, visual);
      }
    }

    if (version !== this.lastFortLinksVersion) {
      this.rebuildFortLinks(slots);
      this.lastFortLinksVersion = version;
    }
  }

  /**
   * Updates Fort placement hover preview ghosts (primary + simultaneous Mirror-X counterpart)
   * or live cyan rubber-band bridge aim arc when using `fort_bridge`. Hidden for non-Fort tools.
   */
  setFortHoverPreview(
    preview: FortPlacementPreview | null,
    tool: EditorToolId,
    slots: readonly FortSlotDef[],
    selectedBridgeSourceId: string | null,
    hoverPoint: Vec3 | null,
  ): void {
    if (this.disposed) return;

    this.fortHoverKeepPrimary.visible = false;
    this.fortHoverKeepMirror.visible = false;
    this.fortHoverSlotPrimary.visible = false;
    this.fortHoverSlotMirror.visible = false;
    this.bridgeRubberBandLine.visible = false;

    if (tool !== 'fort_keep' && tool !== 'fort_slot' && tool !== 'fort_bridge') {
      this.fortHoverGroup.visible = false;
      return;
    }

    if (tool === 'fort_keep' || tool === 'fort_slot') {
      if (!preview || !preview.primary) {
        this.fortHoverGroup.visible = false;
        return;
      }

      const tint = preview.valid ? VALID_GHOST_HEX : INVALID_PIN_HEX;
      this.fortHoverFillMat.color.set(tint);
      this.fortHoverWireMat.color.set(tint);
      this.fortHoverRingMat.color.set(tint);
      this.fortHoverGroup.visible = true;

      if (tool === 'fort_keep') {
        this.fortHoverKeepPrimary.visible = true;
        this.fortHoverKeepPrimary.position.set(
          preview.primary.x + 0.5,
          preview.primary.y,
          preview.primary.z + 0.5,
        );
        if (preview.mirrored) {
          this.fortHoverKeepMirror.visible = true;
          this.fortHoverKeepMirror.position.set(
            preview.mirrored.x + 0.5,
            preview.mirrored.y,
            preview.mirrored.z + 0.5,
          );
        }
      } else {
        this.fortHoverSlotPrimary.visible = true;
        this.fortHoverSlotPrimary.position.set(
          preview.primary.x + 0.5,
          preview.primary.y,
          preview.primary.z + 0.5,
        );
        if (preview.mirrored) {
          this.fortHoverSlotMirror.visible = true;
          this.fortHoverSlotMirror.position.set(
            preview.mirrored.x + 0.5,
            preview.mirrored.y,
            preview.mirrored.z + 0.5,
          );
        }
      }
      return;
    }

    // fort_bridge: live cyan rubber-band arc from selected source slot to hoverPoint
    if (!selectedBridgeSourceId || !hoverPoint) {
      this.fortHoverGroup.visible = false;
      return;
    }

    const source = slots.find((s) => s.id === selectedBridgeSourceId);
    if (!source) {
      this.fortHoverGroup.visible = false;
      return;
    }

    const posAttr = this.bridgeRubberBandGeo.getAttribute('position') as THREE.BufferAttribute;
    writeArcPoints(
      posAttr.array as Float32Array,
      source.x + 0.5,
      source.y + 0.7,
      source.z + 0.5,
      hoverPoint.x,
      hoverPoint.y + 0.7,
      hoverPoint.z,
      BRIDGE_ARC_SEGMENTS,
    );
    posAttr.needsUpdate = true;
    this.bridgeRubberBandGeo.computeBoundingSphere();
    this.bridgeRubberBandLine.computeLineDistances();

    const invalidTarget = preview !== null && !preview.valid && preview.primary !== null;
    this.bridgeRubberBandMat.color.set(invalidTarget ? INVALID_PIN_HEX : BRIDGE_CYAN_HEX);
    this.bridgeRubberBandLine.visible = true;
    this.fortHoverGroup.visible = true;
  }

  private createKeepVisual(id: string): FortKeepVisual {
    const root = new THREE.Group();
    root.name = `fort-keep-${id}`;

    const fillMat = new THREE.MeshBasicMaterial({
      color: TEAM_COLORS[0],
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const wireMat = new THREE.LineBasicMaterial({
      color: TEAM_COLORS[0],
      transparent: true,
      opacity: 0.9,
    });
    const flagMat = new THREE.MeshStandardMaterial({
      color: TEAM_COLORS[0],
      emissive: TEAM_COLORS[0],
      emissiveIntensity: 0.14,
      roughness: 0.4,
      metalness: 0.1,
      side: THREE.DoubleSide,
    });

    const fillMesh = new THREE.Mesh(this.keepBoxGeo, fillMat);
    fillMesh.name = 'fort-keep-fill';
    fillMesh.renderOrder = 8;
    root.add(fillMesh);

    const wireLines = new THREE.LineSegments(this.keepWireGeo, wireMat);
    wireLines.name = 'fort-keep-wire';
    wireLines.renderOrder = 9;
    root.add(wireLines);

    const poleMesh = new THREE.Mesh(this.keepPoleGeo, this.pinPoleMat);
    poleMesh.name = 'fort-keep-pole';
    root.add(poleMesh);

    const flagMesh = new THREE.Mesh(this.keepBannerGeo, flagMat);
    flagMesh.name = 'fort-keep-flag';
    root.add(flagMesh);

    return {
      isKeep: true,
      root,
      fillMesh,
      wireLines,
      flagMesh,
      fillMat,
      wireMat,
      flagMat,
      phaseOffset: hashString(id),
    };
  }

  private createBuildSlotVisual(id: string): FortBuildSlotVisual {
    const root = new THREE.Group();
    root.name = `fort-slot-${id}`;

    const ringMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL_FORT_HEX,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL_FORT_HEX,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const ringMesh = new THREE.Mesh(this.slotPadOuterGeo, ringMat);
    ringMesh.name = 'fort-slot-ring';
    ringMesh.position.y = 0.14;
    ringMesh.renderOrder = 7;
    root.add(ringMesh);

    const innerMesh = new THREE.Mesh(this.slotPadInnerGeo, innerMat);
    innerMesh.name = 'fort-slot-inner';
    innerMesh.position.y = 0.12;
    innerMesh.renderOrder = 6;
    root.add(innerMesh);

    return {
      isKeep: false,
      root,
      ringMesh,
      innerMesh,
      ringMat,
      innerMat,
      phaseOffset: hashString(id),
    };
  }

  private disposeFortVisual(id: string, visual: FortMarkerVisual): void {
    this.fortSlotsSubGroup.remove(visual.root);
    if (visual.isKeep) {
      visual.fillMat.dispose();
      visual.wireMat.dispose();
      visual.flagMat.dispose();
    } else {
      visual.ringMat.dispose();
      visual.innerMat.dispose();
    }
    this.fortVisuals.delete(id);
  }

  private clearFortLinks(): void {
    while (this.fortLinksSubGroup.children.length > 0) {
      this.fortLinksSubGroup.remove(this.fortLinksSubGroup.children[0]);
    }
    for (let i = 0; i < this.fortLinkDisposables.length; i++) {
      this.fortLinkDisposables[i].dispose();
    }
    this.fortLinkDisposables = [];
  }

  private rebuildFortLinks(slots: readonly FortSlotDef[]): void {
    this.clearFortLinks();
    if (slots.length === 0) return;

    const slotById = new Map<string, FortSlotDef>();
    for (let i = 0; i < slots.length; i++) {
      slotById.set(slots[i].id, slots[i]);
    }

    const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const bridgedPairs = new Set<string>();

    // 1. Explicit bridge links -> elevated curved dashed cyan arcs with computeLineDistances()
    for (let i = 0; i < slots.length; i++) {
      const a = slots[i];
      if (a.isKeep || !a.bridgeTargetSlotId || a.bridgeTargetSlotId === a.id) continue;
      const b = slotById.get(a.bridgeTargetSlotId);
      if (!b) continue;

      const key = pairKey(a.id, b.id);
      if (bridgedPairs.has(key)) continue;
      bridgedPairs.add(key);

      const verts = new Float32Array((BRIDGE_ARC_SEGMENTS + 1) * 3);
      writeArcPoints(
        verts,
        a.x + 0.5,
        a.y + 0.65,
        a.z + 0.5,
        b.x + 0.5,
        b.y + 0.65,
        b.z + 0.5,
        BRIDGE_ARC_SEGMENTS,
      );

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      const mat = new THREE.LineDashedMaterial({
        color: BRIDGE_CYAN_HEX,
        dashSize: 1.25,
        gapSize: 0.7,
        transparent: true,
        opacity: 0.95,
      });

      const line = new THREE.Line(geo, mat);
      line.name = `fort-bridge-arc-${a.id}-${b.id}`;
      line.computeLineDistances();
      line.renderOrder = 14;
      this.fortLinksSubGroup.add(line);
      this.fortLinkDisposables.push(geo, mat);
    }

    // 2. Dry-land neighbor edges -> batched semi-transparent solid surface lines
    const seenLandPairs = new Set<string>();
    const landCoords: number[] = [];

    for (let i = 0; i < slots.length; i++) {
      const a = slots[i];
      for (let j = 0; j < a.neighbors.length; j++) {
        const nId = a.neighbors[j];
        if (nId === a.id) continue;
        const key = pairKey(a.id, nId);
        if (bridgedPairs.has(key) || seenLandPairs.has(key)) continue;
        const b = slotById.get(nId);
        if (!b) continue;

        seenLandPairs.add(key);
        landCoords.push(
          a.x + 0.5,
          a.y + 0.35,
          a.z + 0.5,
          b.x + 0.5,
          b.y + 0.35,
          b.z + 0.5,
        );
      }
    }

    if (landCoords.length > 0) {
      const landGeo = new THREE.BufferGeometry();
      landGeo.setAttribute('position', new THREE.Float32BufferAttribute(landCoords, 3));
      const landMat = new THREE.LineBasicMaterial({
        color: LAND_LINK_HEX,
        transparent: true,
        opacity: 0.45,
      });
      const landSegments = new THREE.LineSegments(landGeo, landMat);
      landSegments.name = 'fort-land-links';
      landSegments.renderOrder = 13;
      this.fortLinksSubGroup.add(landSegments);
      this.fortLinkDisposables.push(landGeo, landMat);
    }
  }

  /** Clears and disposes all per-slot Fort marker visuals and cached link resources. */
  clearFortMarkers(): void {
    for (const [id, visual] of Array.from(this.fortVisuals.entries())) {
      this.disposeFortVisual(id, visual);
    }
    this.activeFortIds.clear();
    this.clearFortLinks();
    this.lastFortLinksVersion = -1;
    this.fortHoverGroup.visible = false;
  }

  /** Clears all dynamic Spawn Pin and Fort marker visuals cleanly. */
  clear(): void {
    for (const visual of this.pinVisuals.values()) {
      this.spawnPinsGroup.remove(visual.root);
      visual.ringMat.dispose();
      visual.flagMat.dispose();
    }
    this.pinVisuals.clear();
    this.activePinIds.clear();
    this.clearFortMarkers();
    this.brushGroup.visible = false;
    this.blockCursorGroup.visible = false;
    this.boxPreviewGroup.visible = false;
    this.objectMesher.group.visible = false;
    this.mirrorGuideGroup.visible = false;
    this.centreLine.visible = false;
  }

  /** Releases all shared and per-pin/per-fort GPU geometries and materials. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.visible = false;
    this.clear();

    this.brushRigs.sphere.fillGeo.dispose();
    this.brushRigs.sphere.wireGeo.dispose();
    this.brushRigs.cube.fillGeo.dispose();
    this.brushRigs.cube.wireGeo.dispose();
    this.brushRigs.cylinder.fillGeo.dispose();
    this.brushRigs.cylinder.wireGeo.dispose();
    this.brushFillMat.dispose();
    this.brushWireMat.dispose();

    this.blockBreakWireGeo.dispose();
    this.blockBreakWireMat.dispose();
    this.blockPlaceFillGeo.dispose();
    this.blockPlaceWireGeo.dispose();
    this.blockPlaceFillMat.dispose();
    this.blockPlaceWireMat.dispose();

    this.pinRingGeo.dispose();
    this.pinPoleGeo.dispose();
    this.pinFinialGeo.dispose();
    this.pinFlagGeo.dispose();
    this.pinPoleMat.dispose();

    this.boxPreviewGeo.dispose();
    this.boxPreviewWireGeo.dispose();
    this.boxPreviewFillMat.dispose();
    this.boxPreviewWireMat.dispose();
    this.objectMesher.dispose();
    this.mirrorLineMat.dispose();
    this.mirrorHalfMat.dispose();
    this.centreLine.geometry.dispose();
    this.centreLineMat.dispose();

    this.keepBoxGeo.dispose();
    this.keepWireGeo.dispose();
    this.keepPoleGeo.dispose();
    this.keepBannerGeo.dispose();
    this.slotPadOuterGeo.dispose();
    this.slotPadInnerGeo.dispose();
    this.fortHoverFillMat.dispose();
    this.fortHoverWireMat.dispose();
    this.fortHoverRingMat.dispose();
    this.bridgeRubberBandGeo.dispose();
    this.bridgeRubberBandMat.dispose();
  }
}
