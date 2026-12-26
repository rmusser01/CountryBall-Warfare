import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { DioramaScene } from '../../src/render/DioramaScene';
import { EditorRenderer } from '../../src/render/EditorRenderer';
import { HybridCamera } from '../../src/render/HybridCamera';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { FogTextureController } from '../../src/render/FogShader';
import {
  GRID_X,
  GRID_Y,
  GRID_Z,
  INITIAL_WATER_LEVEL,
  TEAM_COLORS,
  VoxelMaterial,
  type CustomSpawnPin,
  type FortSlotDef,
} from '../../src/sim/game/Types';
import type { FortValidationReport } from '../../src/sim/editor/FortSlotGraph';
import type { FortPlacementPreview } from '../../src/sim/editor/EditorSession';

describe('EditorRenderer brush cursor & spawn pin visuals', () => {
  it('updates ghost brush cursor shapes, syncs valid/invalid spawn pins, and disposes cleanly', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);
    renderer.updateBrushCursor(true, { x: 64, y: 15, z: 64 }, 'sphere', 4, 'add', VoxelMaterial.GRASS);
    renderer.updateBrushCursor(true, { x: 64, y: 15, z: 64 }, 'cube', 3, 'carve', VoxelMaterial.ROCK);
    renderer.updateBrushCursor(true, { x: 64, y: 15, z: 64 }, 'cylinder', 2, 'tunnel', VoxelMaterial.ROCK, { x: 1, y: 0, z: 0 });

    const pins: CustomSpawnPin[] = [
      { id: 'p1', x: 50.5, y: 15, z: 50.5, teamIndex: 0 },
      { id: 'p2', x: 70.5, y: 15, z: 70.5, teamIndex: null },
      { id: 'p3', x: 80.5, y: 4, z: 80.5, teamIndex: 1 },
    ];
    renderer.syncSpawnPins(pins, (p) => (p.id === 'p3' ? 'submerged' : 'valid'), 'p2', 0.5);
    const pinGroup = renderer.group.getObjectByName('editor-spawn-pins');
    expect(pinGroup?.children).toHaveLength(3);

    // Removing a pin disposes and removes its visual
    renderer.syncSpawnPins(pins.slice(0, 1), () => 'valid', null, 1.0);
    expect(pinGroup?.children).toHaveLength(1);

    expect(() => renderer.dispose()).not.toThrow();
  });

  it('elongates tunnel cursor along tunnelDir, toggles shapes, and hides when disabled', () => {
    const renderer = new EditorRenderer();
    expect(renderer.group.visible).toBe(false);

    renderer.setVisible(true);
    expect(renderer.group.visible).toBe(true);

    renderer.updateBrushCursor(
      true,
      { x: 30, y: 12, z: 40 },
      'sphere',
      3,
      'tunnel',
      VoxelMaterial.ROCK,
      { x: 1, y: 0, z: 0 },
    );

    const brushGroup = renderer.group.getObjectByName('editor-brush-cursor');
    expect(brushGroup).toBeDefined();
    expect(brushGroup?.visible).toBe(true);
    // Tunnel length is radius * 2.5 = 7.5, centered at pos + dir * 3.75 => x = 33.75
    expect(brushGroup?.position.x).toBeCloseTo(33.75, 4);
    expect(brushGroup?.position.y).toBeCloseTo(12, 4);
    expect(brushGroup?.position.z).toBeCloseTo(40, 4);
    expect(brushGroup?.scale.x).toBeCloseTo(3, 4);
    expect(brushGroup?.scale.y).toBeCloseTo(3.75, 4);
    expect(brushGroup?.scale.z).toBeCloseTo(3, 4);

    // Hiding cursor via visible=false or pos=null hides brush group
    renderer.updateBrushCursor(false, null, 'sphere', 3, 'add', VoxelMaterial.GRASS);
    expect(brushGroup?.visible).toBe(false);

    renderer.dispose();
  });

  it('color-codes team/any/invalid spawn pins, enlarges hovered ring, and disposes removed per-pin materials', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);

    const pins: CustomSpawnPin[] = [
      { id: 't1', x: 40.5, y: 14, z: 40.5, teamIndex: 0 },
      { id: 'any', x: 50.5, y: 14, z: 50.5, teamIndex: null },
      { id: 'bad', x: 60.5, y: 3, z: 60.5, teamIndex: 2 },
    ];

    renderer.syncSpawnPins(
      pins,
      (p) => (p.id === 'bad' ? 'submerged' : 'valid'),
      'any',
      0.2,
    );

    const pinGroup = renderer.group.getObjectByName('editor-spawn-pins') as THREE.Group;
    const t1Root = pinGroup.getObjectByName('spawn-pin-t1') as THREE.Group;
    const anyRoot = pinGroup.getObjectByName('spawn-pin-any') as THREE.Group;
    const badRoot = pinGroup.getObjectByName('spawn-pin-bad') as THREE.Group;

    expect(t1Root).toBeDefined();
    expect(anyRoot).toBeDefined();
    expect(badRoot).toBeDefined();

    const t1Flag = t1Root.getObjectByName('spawn-pin-flag') as THREE.Mesh;
    const anyFlag = anyRoot.getObjectByName('spawn-pin-flag') as THREE.Mesh;
    const badFlag = badRoot.getObjectByName('spawn-pin-flag') as THREE.Mesh;
    const t1Ring = t1Root.getObjectByName('spawn-pin-ring') as THREE.Mesh;
    const anyRing = anyRoot.getObjectByName('spawn-pin-ring') as THREE.Mesh;

    const expectedTeam0 = new THREE.Color(TEAM_COLORS[0]);
    const expectedAny = new THREE.Color('#fbbf24');
    const expectedInvalid = new THREE.Color('#ef4444');

    expect((t1Flag.material as THREE.MeshStandardMaterial).color.getHex()).toBe(expectedTeam0.getHex());
    expect((anyFlag.material as THREE.MeshStandardMaterial).color.getHex()).toBe(expectedAny.getHex());
    expect((badFlag.material as THREE.MeshStandardMaterial).color.getHex()).toBe(expectedInvalid.getHex());

    // Hovered pin ring is enlarged relative to normal valid pin ring
    expect(anyRing.scale.x).toBeGreaterThan(t1Ring.scale.x);

    // Spy on per-pin materials of 'bad' before removing it
    const badFlagDispose = vi.spyOn(badFlag.material as THREE.Material, 'dispose');
    const badRing = badRoot.getObjectByName('spawn-pin-ring') as THREE.Mesh;
    const badRingDispose = vi.spyOn(badRing.material as THREE.Material, 'dispose');

    renderer.syncSpawnPins(pins.slice(0, 2), () => 'valid', null, 0.5);
    expect(pinGroup.children).toHaveLength(2);
    expect(badFlagDispose).toHaveBeenCalledTimes(1);
    expect(badRingDispose).toHaveBeenCalledTimes(1);

    // Final dispose cleans up remaining pins and is idempotent
    const t1FlagDispose = vi.spyOn(t1Flag.material as THREE.Material, 'dispose');
    renderer.dispose();
    expect(t1FlagDispose).toHaveBeenCalledTimes(1);
    expect(pinGroup.children).toHaveLength(0);
    expect(() => renderer.dispose()).not.toThrow();
  });

  it('renders 1x1 Minecraft block break wireframe and adjacent placement ghost and disposes cleanly', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);
    renderer.updateBlockCursor(true, { x: 40, y: 12, z: 50 }, { x: 40, y: 13, z: 50 }, VoxelMaterial.ROCK);

    const blockGroup = renderer.group.getObjectByName('editor-block-cursor');
    const brushGroup = renderer.group.getObjectByName('editor-brush-cursor');
    expect(blockGroup?.visible).toBe(true);
    expect(brushGroup?.visible).toBe(false);

    const breakBox = renderer.group.getObjectByName('editor-block-break');
    const placeBox = renderer.group.getObjectByName('editor-block-place');
    expect(breakBox?.position.x).toBeCloseTo(40.5, 3);
    expect(breakBox?.position.y).toBeCloseTo(12.5, 3);
    expect(placeBox?.position.y).toBeCloseTo(13.5, 3);

    // Switching to multi-voxel brush hides 1x1 block cursor
    renderer.updateBrushCursor(true, { x: 40, y: 12, z: 50 }, 'sphere', 3, 'add', VoxelMaterial.GRASS);
    expect(blockGroup?.visible).toBe(false);
    expect(brushGroup?.visible).toBe(true);

    renderer.dispose();
    expect(renderer.group.visible).toBe(false);
  });
});

describe('EditorRenderer box preview', () => {
  it('covers exactly the cells of the range, and hides on null', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);
    renderer.updateBoxPreview({ min: { x: 2, y: 3, z: 4 }, max: { x: 5, y: 3, z: 6 } });
    const box = renderer.group.getObjectByName('editor-box-preview')!;
    expect(box.visible).toBe(true);
    expect(box.scale.toArray()).toEqual([4, 1, 3]);
    expect(box.position.toArray()).toEqual([4, 3.5, 5.5]);
    renderer.updateBoxPreview(null);
    expect(box.visible).toBe(false);
    renderer.dispose();
  });
});

describe('EditorRenderer Raise column preview', () => {
  it('shows a column of height 2r standing on the ground', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);
    const at = (shape: 'sphere' | 'cube') =>
      renderer.updateBrushCursor(true, { x: 30, y: 12, z: 40 }, shape, 3, 'raise', VoxelMaterial.GRASS);
    const vis = (n: string) => renderer.group.getObjectByName(n)?.visible;
    const g = renderer.group.getObjectByName('editor-brush-cursor');
    at('sphere');
    expect(vis('editor-brush-cylinder')).toBe(true);
    expect(vis('editor-brush-sphere')).toBe(false);
    expect(g?.position.y).toBeCloseTo(15, 4);
    expect(g?.scale.toArray()).toEqual([3, 3, 3]);
    at('cube');
    expect(vis('editor-brush-cube')).toBe(true);
    expect(vis('editor-brush-cylinder')).toBe(false);
    renderer.dispose();
  });
});

describe('DioramaScene dynamic walnut frame water height', () => {
  function createHeadlessDiorama(): DioramaScene {
    const raw = Object.create(DioramaScene.prototype) as Record<string, unknown>;
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#e7d3be', 180, 340);
    raw.scene = scene;
    raw.camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 500);
    raw.fogTexture = new FogTextureController();
    raw.sunLight = new THREE.DirectionalLight('#fff5e4', 1.55);
    raw.rimLight = new THREE.DirectionalLight('#b5d8ff', 0.35);
    raw.boardGroup = null;
    raw.boardDisposables = [];
    raw.boardSizeX = GRID_X;
    raw.boardSizeY = GRID_Y;
    raw.boardSizeZ = GRID_Z;
    raw.baseWaterLevel = INITIAL_WATER_LEVEL;
    raw.builtFrameTopY = Math.max(7.2, INITIAL_WATER_LEVEL + 1.4);
    raw.currentWaterLevel = INITIAL_WATER_LEVEL;
    raw.targetWaterLevel = INITIAL_WATER_LEVEL;

    const diorama = raw as unknown as DioramaScene;
    diorama.resizeBoard(GRID_X, GRID_Y, GRID_Z, INITIAL_WATER_LEVEL);
    return diorama;
  }

  function getFrameMaxY(scene: THREE.Scene): number {
    const frame = scene.getObjectByName('tabletop-border-frame') as THREE.Group;
    expect(frame).toBeDefined();
    frame.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(frame);
    return box.max.y;
  }

  function collectBoardGpuResources(scene: THREE.Scene): Array<{ dispose(): void }> {
    const board = scene.getObjectByName('diorama-board');
    expect(board).toBeDefined();
    const resources = new Set<{ dispose(): void }>();
    board?.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        resources.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          for (const mat of obj.material) resources.add(mat);
        } else {
          resources.add(obj.material);
        }
      }
    });
    return [...resources];
  }

  it('pushes the haze back for a far camera and restores it at 0', () => {
    const diorama = createHeadlessDiorama();
    const fog = diorama.scene.fog as THREE.Fog;
    const normal = [fog.near, fog.far];
    diorama.setFogForViewDistance(900);
    expect(fog.near).toBe(900);
    expect(fog.far).toBeGreaterThan(900 + fog.near * 0.2);
    expect(diorama.camera.far).toBeGreaterThanOrEqual(fog.far);
    diorama.setFogForViewDistance(0);
    expect([fog.near, fog.far]).toEqual(normal);
  });

  it('scales walnut frame height to Math.max(7.2, baseWaterLevel + 1.4) and disposes old GPU resources', () => {
    const diorama = createHeadlessDiorama();

    // Initial water level 6.0 -> frameTopY = 7.4
    expect(getFrameMaxY(diorama.scene)).toBeCloseTo(7.4, 3);

    // Lowering water level to 2.0 clamps frameTopY at 7.2 and disposes all old geometries & materials
    const oldResourcesA = collectBoardGpuResources(diorama.scene);
    expect(oldResourcesA.length).toBeGreaterThan(0);
    const spiesA = oldResourcesA.map((r) => vi.spyOn(r, 'dispose'));
    diorama.setBaseWaterLevel(2.0);
    expect(getFrameMaxY(diorama.scene)).toBeCloseTo(7.2, 3);
    for (const spy of spiesA) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    // Changing water level from 2.0 -> 4.0 keeps frameTopY at 7.2 (delta <= 0.05) -> no rebuild
    const oldResourcesB = collectBoardGpuResources(diorama.scene);
    const spiesB = oldResourcesB.map((r) => vi.spyOn(r, 'dispose'));
    diorama.setBaseWaterLevel(4.0);
    for (const spy of spiesB) {
      expect(spy).not.toHaveBeenCalled();
    }

    // Raising water level to 14.0 scales walnut frame top up to 15.4 and disposes previous batch
    diorama.setBaseWaterLevel(14.0);
    expect(getFrameMaxY(diorama.scene)).toBeCloseTo(15.4, 3);
    for (const spy of spiesB) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    // Cleanup headless fogTexture
    diorama.fogTexture.dispose();
  });

  it('side style: no frame, a sea front face and a dark backdrop, kept through water changes', () => {
    const diorama = createHeadlessDiorama();
    const has = (name: string) => diorama.scene.getObjectByName(name) !== undefined;
    expect(has('tabletop-border-frame')).toBe(true);
    expect(has('side-backdrop')).toBe(false);

    diorama.resizeBoard(192, 72, 8, 6, 'side');
    expect(diorama.getBoardSize()).toEqual({ sizeX: 192, sizeY: 72, sizeZ: 8, style: 'side' });
    expect(has('tabletop-border-frame')).toBe(false);
    const front = diorama.scene.getObjectByName('ocean-front-face') as THREE.Mesh;
    const backdrop = diorama.scene.getObjectByName('side-backdrop') as THREE.Mesh;
    diorama.scene.updateMatrixWorld(true);
    const frontBox = new THREE.Box3().setFromObject(front);
    expect(frontBox.min.z).toBeGreaterThan(8 - 1e-9); // in front of the strip
    expect(frontBox.max.y).toBeCloseTo(INITIAL_WATER_LEVEL, 3); // hangs from the surface
    expect(frontBox.min.y).toBeLessThan(0);
    expect(new THREE.Box3().setFromObject(backdrop).max.z).toBeLessThan(0);

    diorama.setBaseWaterLevel(14);
    expect(diorama.getBoardSize().style).toBe('side');
    expect(has('tabletop-border-frame')).toBe(false);

    diorama.setFogRange(120, 180);
    const fog = diorama.scene.fog as THREE.Fog;
    expect([fog.near, fog.far]).toEqual([120, 180]);
    diorama.setFogRange(400, 1200);
    expect(diorama.camera.far).toBeGreaterThanOrEqual(1200);

    diorama.resizeBoard(128, 64, 128, 6);
    expect(diorama.getBoardSize().style).toBe('tabletop');
    expect(has('tabletop-border-frame')).toBe(true);
    expect(has('side-backdrop')).toBe(false);
    diorama.fogTexture.dispose();
  });

  it('side style fits the haze and the near/far planes to the side camera; tabletop resets them', () => {
    const diorama = createHeadlessDiorama();
    diorama.resizeBoard(352, 96, 8, 8, 'side');
    const cam = diorama.camera;
    cam.aspect = 9 / 16; // portrait, fully zoomed out: the worst depth precision
    cam.updateProjectionMatrix();
    const hybrid = new HybridCamera();
    hybrid.setSideBoard(352, 96, 4);
    const grid = new VoxelGrid(352, 96, 8, { strip: true });
    hybrid.update(cam, null, grid, 1 / 60);
    hybrid.zoom(1e6);
    hybrid.update(cam, null, grid, 1 / 60);

    diorama.fitSideFog();
    const nearestStripDepth = cam.position.z - 8.5; // the sea's front face, just in front of the strip
    expect(cam.near).toBeGreaterThan(0.15);
    expect(cam.near).toBeLessThan(nearestStripDepth);
    const fog = diorama.scene.fog as THREE.Fog;
    expect(fog.near).toBeCloseTo(cam.position.z, 6); // the strip's back face: the whole strip is clear
    expect(fog.far).toBeGreaterThan(cam.position.z + 16); // the backdrop, 16 behind, only partly hazed
    expect(cam.far).toBeGreaterThanOrEqual(fog.far);

    diorama.resizeBoard(128, 64, 128, 6);
    expect(cam.near).toBe(0.15);
    diorama.fitSideFog(); // a tabletop board is left alone
    expect(cam.near).toBe(0.15);
    diorama.fogTexture.dispose();
  });
});

describe('EditorRenderer 3D Fort markers, version-gated links, hover ghosts & GPU disposal', () => {
  function makeSampleFortSlots(): FortSlotDef[] {
    return [
      {
        id: 't0_keep',
        x: 24,
        y: 15,
        z: 64,
        ownerTeamIndex: 0,
        isKeep: true,
        neighbors: ['t0_s1'],
      },
      {
        id: 't0_s1',
        x: 42,
        y: 15,
        z: 64,
        ownerTeamIndex: 0,
        isKeep: false,
        neighbors: ['t0_keep', 'center_0'],
        bridgeTargetSlotId: 'center_0',
      },
      {
        id: 'center_0',
        x: 64,
        y: 15,
        z: 64,
        ownerTeamIndex: null,
        isKeep: false,
        neighbors: ['t0_s1'],
      },
    ];
  }

  function makeValidation(overrides?: Partial<Record<string, 'valid' | 'invalid_pad'>>): FortValidationReport {
    const slotStatuses = new Map<string, 'valid' | 'out_of_bounds' | 'overlap' | 'invalid_pad' | 'bad_bridge' | 'duplicate_keep'>([
      ['t0_keep', overrides?.t0_keep ?? 'valid'],
      ['t0_s1', overrides?.t0_s1 ?? 'valid'],
      ['center_0', overrides?.center_0 ?? 'valid'],
    ]);
    return {
      ready: false,
      teamCount: 0,
      issues: [],
      slotStatuses,
    };
  }

  it('renders Keep 13x13x7 ghost + flag, 7x7 octagonal Slot pads, land links & dashed cyan bridge arcs with computeLineDistances()', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);

    const slots = makeSampleFortSlots();
    const validation = makeValidation({ t0_keep: 'invalid_pad' });
    renderer.syncFortMarkers(slots, 1, validation, 't0_s1', 0.25);

    const fortGroup = renderer.group.getObjectByName('editor-fort-markers') as THREE.Group;
    const slotsGroup = renderer.group.getObjectByName('editor-fort-slots') as THREE.Group;
    const linksGroup = renderer.group.getObjectByName('editor-fort-links') as THREE.Group;
    expect(fortGroup).toBeDefined();
    expect(slotsGroup.children).toHaveLength(3);

    // Keep box has 13x7x13 bounding dimensions + flag banner
    const keepRoot = slotsGroup.getObjectByName('fort-keep-t0_keep') as THREE.Group;
    expect(keepRoot).toBeDefined();
    const keepFill = keepRoot.getObjectByName('fort-keep-fill') as THREE.Mesh;
    expect(keepFill).toBeDefined();
    keepFill.geometry.computeBoundingBox();
    const bb = keepFill.geometry.boundingBox!;
    expect(bb.max.x - bb.min.x).toBeCloseTo(13, 3);
    expect(bb.max.y - bb.min.y).toBeCloseTo(7, 3);
    expect(bb.max.z - bb.min.z).toBeCloseTo(13, 3);
    // Invalid Keep pulses red (#ef4444)
    expect((keepFill.material as THREE.MeshBasicMaterial).color.getHex()).toBe(
      new THREE.Color('#ef4444').getHex(),
    );

    // Selected bridge source slot highlights bright cyan (#22d3ee)
    const selectedSlotRoot = slotsGroup.getObjectByName('fort-slot-t0_s1') as THREE.Group;
    const selectedRing = selectedSlotRoot.getObjectByName('fort-slot-ring') as THREE.Mesh;
    expect((selectedRing.material as THREE.MeshBasicMaterial).color.getHex()).toBe(
      new THREE.Color('#22d3ee').getHex(),
    );

    // Neutral slot uses gold (#facc15)
    const neutralRoot = slotsGroup.getObjectByName('fort-slot-center_0') as THREE.Group;
    const neutralRing = neutralRoot.getObjectByName('fort-slot-ring') as THREE.Mesh;
    expect((neutralRing.material as THREE.MeshBasicMaterial).color.getHex()).toBe(
      new THREE.Color('#facc15').getHex(),
    );

    // Links group contains both land links (LineSegments) and dashed cyan bridge arc with lineDistance populated
    const landLinks = linksGroup.getObjectByName('fort-land-links') as THREE.LineSegments;
    expect(landLinks).toBeDefined();
    const bridgeArc = linksGroup.children.find(
      (obj) => obj instanceof THREE.Line && obj.material instanceof THREE.LineDashedMaterial,
    ) as THREE.Line | undefined;
    expect(bridgeArc).toBeDefined();
    expect(bridgeArc!.geometry.getAttribute('lineDistance')).toBeDefined();
    expect((bridgeArc!.material as THREE.LineDashedMaterial).color.getHex()).toBe(
      new THREE.Color('#22d3ee').getHex(),
    );

    // Version-gated rebuild: calling syncFortMarkers again with SAME version (1) must NOT dispose/rebuild links!
    const linkDisposables: Array<{ dispose(): void }> = [];
    linksGroup.traverse((obj) => {
      if (obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        linkDisposables.push(obj.geometry);
        if (!Array.isArray(obj.material)) linkDisposables.push(obj.material);
      }
    });
    const linkSpies = linkDisposables.map((r) => vi.spyOn(r, 'dispose'));

    renderer.syncFortMarkers(slots, 1, validation, 't0_s1', 0.5);
    for (const spy of linkSpies) {
      expect(spy).not.toHaveBeenCalled();
    }

    // Bumping version to 2 strictly disposes previous link geometries & materials and rebuilds
    renderer.syncFortMarkers(slots, 2, validation, null, 0.75);
    for (const spy of linkSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    renderer.dispose();
  });

  it('renders hover & Mirror-X ghosts, cyan bridge rubber-band line, and strictly disposes all Fort GPU resources', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);

    const slots = makeSampleFortSlots();
    const validation = makeValidation();
    renderer.syncFortMarkers(slots, 1, validation, null, 0.1);

    const hoverGroup = renderer.group.getObjectByName('editor-fort-hover') as THREE.Group;
    expect(hoverGroup).toBeDefined();

    // Valid Keep hover + simultaneous Mirror-X ghost -> green (#22c55e)
    const keepPreview: FortPlacementPreview = {
      valid: true,
      action: 'place',
      primary: { id: 'p', x: 24, y: 15, z: 64, ownerTeamIndex: 0, isKeep: true, neighbors: [] },
      mirrored: { id: 'm', x: 103, y: 15, z: 64, ownerTeamIndex: 1, isKeep: true, neighbors: [] },
    };
    renderer.setFortHoverPreview(keepPreview, 'fort_keep', slots, null, { x: 24.5, y: 15, z: 64.5 });
    expect(hoverGroup.visible).toBe(true);
    const primaryKeepGhost = hoverGroup.getObjectByName('fort-hover-keep-primary') as THREE.Group;
    const mirrorKeepGhost = hoverGroup.getObjectByName('fort-hover-keep-mirror') as THREE.Group;
    expect(primaryKeepGhost.visible).toBe(true);
    expect(mirrorKeepGhost.visible).toBe(true);

    // Invalid Slot hover -> red (#ef4444), mirror hidden when mirrored is null
    const badSlotPreview: FortPlacementPreview = {
      valid: false,
      reason: 'Overlaps Keep',
      action: 'reject',
      primary: { id: 'p', x: 30, y: 15, z: 64, ownerTeamIndex: 0, isKeep: false, neighbors: [] },
      mirrored: null,
    };
    renderer.setFortHoverPreview(badSlotPreview, 'fort_slot', slots, null, { x: 30.5, y: 15, z: 64.5 });
    const primarySlotGhost = hoverGroup.getObjectByName('fort-hover-slot-primary') as THREE.Group;
    const mirrorSlotGhost = hoverGroup.getObjectByName('fort-hover-slot-mirror') as THREE.Group;
    expect(primarySlotGhost.visible).toBe(true);
    expect(mirrorSlotGhost.visible).toBe(false);

    // Bridge rubber-band line from selectedBridgeSourceId to hoverPoint
    renderer.setFortHoverPreview(null, 'fort_bridge', slots, 't0_s1', { x: 64.5, y: 15, z: 64.5 });
    const rubberBand = hoverGroup.getObjectByName('fort-hover-bridge-rubberband') as THREE.Line;
    expect(hoverGroup.visible).toBe(true);
    expect(rubberBand.visible).toBe(true);
    expect(rubberBand.geometry.getAttribute('lineDistance')).toBeDefined();

    // Non-Fort tool hides hover preview
    renderer.setFortHoverPreview(keepPreview, 'add', slots, null, { x: 24.5, y: 15, z: 64.5 });
    expect(hoverGroup.visible).toBe(false);

    // Collect GPU resources across Fort markers & links and verify strict dispose()
    const fortGroup = renderer.group.getObjectByName('editor-fort-markers') as THREE.Group;
    const gpuResources = new Set<{ dispose(): void }>();
    fortGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        gpuResources.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          for (const mat of obj.material) gpuResources.add(mat);
        } else {
          gpuResources.add(obj.material);
        }
      }
    });
    expect(gpuResources.size).toBeGreaterThan(0);
    const disposeSpies = [...gpuResources].map((r) => vi.spyOn(r, 'dispose'));

    renderer.dispose();
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalled();
    }
    expect(() => renderer.dispose()).not.toThrow();
  });

  it('hides blockCursorGroup when switching from 1x1 block cursor to Fort tools', () => {
    const renderer = new EditorRenderer();
    renderer.setVisible(true);

    const blockCursorGroup = renderer.group.getObjectByName('editor-block-cursor') as THREE.Group;
    expect(blockCursorGroup).toBeDefined();

    renderer.updateBlockCursor(
      true,
      { x: 10, y: 12, z: 10 },
      { x: 10, y: 13, z: 10 },
      VoxelMaterial.GRASS,
    );
    expect(blockCursorGroup.visible).toBe(true);

    renderer.updateBrushCursor(
      true,
      { x: 10, y: 12, z: 10 },
      'sphere',
      3,
      'fort_keep',
      VoxelMaterial.GRASS,
      null,
    );
    expect(blockCursorGroup.visible).toBe(false);

    renderer.dispose();
  });

  it('picks the drawn pin under the cursor by its flag, but not through terrain', () => {
    const r = new EditorRenderer();
    const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 2000);
    camera.position.set(10.5, 14, 300);
    camera.lookAt(10.5, 14, 10.5);
    camera.updateMatrixWorld();
    const pins = [{ id: 'a', x: 10.5, y: 8, z: 10.5, teamIndex: null }];
    r.syncSpawnPins(pins, () => 'valid', null, 0, camera.position);
    const root = r.group.getObjectByName('spawn-pin-a')!;
    root.updateMatrixWorld();
    const flag = root.localToWorld(new THREE.Vector3(0.5, 2.5, 0)).project(camera);
    expect(r.pickSpawnPin(camera, flag.x, flag.y)).toBe('a');
    expect(r.pickSpawnPin(camera, 0.9, 0.9)).toBeNull();
    expect(r.pickSpawnPin(camera, flag.x, flag.y, 10)).toBeNull(); // terrain in front
    r.dispose();
  });

  it('grows spawn pins with camera distance', () => {
    const r = new EditorRenderer();
    const pins = [{ id: 'a', x: 10.5, y: 8, z: 10.5, teamIndex: null }];
    const scale = (away?: number) => {
      const eye = away === undefined ? undefined : { x: 10.5, y: 8, z: 10.5 + away };
      r.syncSpawnPins(pins, () => 'valid', null, 0, eye);
      return r.group.getObjectByName('spawn-pin-a')!.scale.x;
    };
    expect(scale(20)).toBe(1);
    expect(scale(240)).toBeCloseTo(3);
    expect(scale(10000)).toBe(4);
    expect(scale()).toBe(1);
    r.dispose();
  });
});

describe('EditorRenderer saved-object preview and mirror guide', () => {
  const shape = () => ({ w: 3, h: 2, d: 1, voxels: Uint8Array.from([9, 0, 9, 0, 11, 0]) });
  const meshes = (root: THREE.Object3D) => root.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh);

  it('shows the object see-through at its origin and re-meshes only for a new one', () => {
    const renderer = new EditorRenderer();
    const first = shape();
    renderer.updateObjectPreview(first, { x: 10, y: 2, z: 20 }, 'temperate');
    const group = renderer.group.getObjectByName('editor-object-preview')!;
    expect(group.visible).toBe(true);
    expect(group.position.toArray()).toEqual([10, 2, 20]);
    const [mesh] = meshes(group);
    expect(mesh.castShadow).toBe(false);
    expect((mesh.material as THREE.Material).transparent).toBe(true);
    const geometry = mesh.geometry;
    renderer.updateObjectPreview(first, { x: 11, y: 2, z: 20 }, 'temperate');
    expect(meshes(group)[0].geometry).toBe(geometry);
    expect(group.position.x).toBe(11);
    renderer.updateObjectPreview(shape(), { x: 11, y: 2, z: 20 }, 'temperate');
    expect(meshes(group)[0].geometry).not.toBe(geometry);
    renderer.updateObjectPreview(null, null, 'temperate');
    expect(group.visible).toBe(false);
    renderer.dispose();
    expect(meshes(group)).toHaveLength(0);
  });

  it('draws the middle line and tints the half that will be replaced', () => {
    const renderer = new EditorRenderer();
    const guide = renderer.group.getObjectByName('editor-mirror-guide')!;
    expect(guide.visible).toBe(false);
    const line = guide.getObjectByName('editor-mirror-line')!;
    const half = guide.getObjectByName('editor-mirror-half')!;
    renderer.updateMirrorGuide({ sizeX: 128, sizeZ: 128, y: 7, replace: null });
    expect(guide.visible).toBe(true);
    expect([line.position.x, half.visible]).toEqual([64, false]);
    renderer.updateMirrorGuide({ sizeX: 128, sizeZ: 128, y: 7, replace: 'high' });
    expect([half.visible, half.position.x, half.scale.x]).toEqual([true, 96, 64]);
    renderer.updateMirrorGuide({ sizeX: 128, sizeZ: 128, y: 7, replace: 'low' });
    expect(half.position.x).toBe(32);
    renderer.updateMirrorGuide(null);
    expect(guide.visible).toBe(false);
    renderer.dispose();
  });

  it('lays the centre line over the ground and the water, and follows an edit', () => {
    const renderer = new EditorRenderer();
    const line = renderer.group.getObjectByName('editor-centre-line') as THREE.Mesh;
    expect(line.visible).toBe(false);
    const grid = new VoxelGrid(16, 32, 16);
    for (let z = 0; z < 8; z++) grid.set(8, 10, z, VoxelMaterial.GRASS);
    renderer.updateCentreLine(grid, 7);
    const heightAt = (z: number): number => line.geometry.getAttribute('position').getY(z * 4);
    expect(line.visible).toBe(true);
    expect(line.geometry.getAttribute('position').getX(0)).toBeCloseTo(7.7);
    expect([heightAt(2), heightAt(12)]).toEqual([expect.closeTo(11.06), expect.closeTo(7.3)]);
    grid.set(7, 20, 2, VoxelMaterial.BRICK);
    renderer.updateCentreLine(grid, 7);
    expect(heightAt(2)).toBeCloseTo(21.06);
    renderer.updateCentreLine(null);
    expect(line.visible).toBe(false);
    renderer.dispose();
  });
});
