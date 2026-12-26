import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { computeBlockTargets, raycastEditorFromNdc } from '../../src/app/EditorAim';
import { EditorSession } from '../../src/sim/editor/EditorSession';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

// A floor whose top is at y = 6, open sea beyond x = 20, water at 4.
function aim(x: number) {
  const grid = new VoxelGrid();
  for (let i = 0; i <= 20; i++) {
    for (let z = 0; z <= 20; z++) {
      for (let y = 0; y <= 5; y++) grid.set(i, y, z, VoxelMaterial.ROCK);
    }
  }
  const session = new EditorSession({ grid, waterLevel: 4 });
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(x, 40, 10.5);
  camera.up.set(0, 0, -1);
  camera.lookAt(x, 0, 10.5);
  camera.updateMatrixWorld();
  const hit = raycastEditorFromNdc(session, camera, 0, 0, 100, true, null);
  return computeBlockTargets(hit, grid, session.waterLevel);
}

describe('editor aiming', () => {
  it('breaks the block whose top face is hit and places on top of it', () => {
    expect(aim(10.5)).toEqual({ breakVoxel: { x: 10, y: 5, z: 10 }, placeVoxel: { x: 10, y: 6, z: 10 } });
  });

  it('has nothing to break where the ray lands on the water plane', () => {
    expect(aim(30.5)).toEqual({ breakVoxel: null, placeVoxel: { x: 30, y: 4, z: 10 } });
  });
});
