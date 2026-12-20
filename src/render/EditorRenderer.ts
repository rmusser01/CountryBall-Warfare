import * as THREE from 'three';
import type { SpawnPinStatus } from '../sim/editor/EditorSession';
import type { BrushShape, EditorToolId } from '../sim/editor/VoxelBrush';
import { TEAM_COLORS, VoxelMaterial, type CustomSpawnPin, type Vec3 } from '../sim/game/Types';

const ANY_TEAM_HEX = '#fbbf24';
const INVALID_PIN_HEX = '#ef4444';

const MATERIAL_CURSOR_COLORS: Record<VoxelMaterial, { fill: string; wire: string }> = {
  [VoxelMaterial.AIR]: { fill: '#94a3b8', wire: '#e2e8f0' },
  [VoxelMaterial.GRASS]: { fill: '#5eb842', wire: '#bbf7d0' },
  [VoxelMaterial.DIRT]: { fill: '#9a6b42', wire: '#fed7aa' },
  [VoxelMaterial.ROCK]: { fill: '#7b848e', wire: '#e2e8f0' },
  [VoxelMaterial.SAND]: { fill: '#e6cc86', wire: '#fef08a' },
  [VoxelMaterial.SNOW]: { fill: '#edf4fa', wire: '#ffffff' },
  [VoxelMaterial.CHARRED]: { fill: '#4a4448', wire: '#cbd5e1' },
  [VoxelMaterial.BEDROCK]: { fill: '#525c68', wire: '#cbd5e1' },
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

  private readonly pinVisuals = new Map<string, SpawnPinVisual>();
  private readonly activePinIds = new Set<string>();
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
    if (this.disposed || !visible || !pos) {
      this.brushGroup.visible = false;
      return;
    }

    this.blockCursorGroup.visible = false;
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
        : tool === 'raise'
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
    } else if (tool === 'raise') {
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

  /** Releases all shared and per-pin GPU geometries and materials. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.visible = false;
    this.brushGroup.visible = false;
    this.blockCursorGroup.visible = false;

    for (const visual of this.pinVisuals.values()) {
      this.spawnPinsGroup.remove(visual.root);
      visual.ringMat.dispose();
      visual.flagMat.dispose();
    }
    this.pinVisuals.clear();
    this.activePinIds.clear();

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
  }
}
