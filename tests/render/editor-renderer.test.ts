import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { DioramaScene } from '../../src/render/DioramaScene';
import { EditorRenderer } from '../../src/render/EditorRenderer';
import { FogTextureController } from '../../src/render/FogShader';
import {
  GRID_X,
  GRID_Y,
  GRID_Z,
  INITIAL_WATER_LEVEL,
  TEAM_COLORS,
  VoxelMaterial,
  type CustomSpawnPin,
} from '../../src/sim/game/Types';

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
});
