import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app/App';
import { createMatchScene } from '../../src/app/MatchScene';
import { GraveField } from '../../src/render/GraveField';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

// Both draw on a canvas, which node has not got.
vi.mock('../../src/render/CountryballMesh', async () => {
  const { Group } = await import('three');
  return {
    CountryballMesh: class {
      root = new Group();
      sync = vi.fn(() => {
        this.root.visible = true;
      });
      dispose = vi.fn();
      setIndicatorLift() {}
    },
  };
});
vi.mock('../../src/render/NameplateSprite', async () => {
  const { Object3D } = await import('three');
  return {
    nameplateScale: () => 1,
    NameplateSprite: class {
      sprite = new Object3D();
      update() {}
      setScale() {}
      dispose() {}
    },
  };
});

function setup() {
  const unit = { id: 'u1', teamIndex: 0, alive: true, pos: { x: 5, y: 10, z: 5 }, hp: 100, capsuleHeight: 1 };
  const view = {
    units: [unit],
    teams: [{ color: '#ff0000' }],
    config: { teams: [] },
    activeUnitId: null,
    damageMultiplier: 1,
    lowGravityActive: false,
    fog: { isUnitVisibleToTeam: () => true },
    getViewerTeamIndex: () => null,
  };
  const scene = new THREE.Scene();
  const graveField = new GraveField({ flagTexture: () => null });
  const nothing = { handleEvents: () => {} };
  const app = {
    diorama: { scene, canvas: { clientHeight: 600 }, camera: new THREE.PerspectiveCamera() },
    graveField,
    camera: { mode: 'side', aimScale: 1 },
    modes: { session: { view } },
    effects: nothing,
    fortRenderer: nothing,
    sound: nothing,
  } as unknown as App;
  const matchScene = createMatchScene(app);
  const balls = scene.getObjectByName('units-root')!;
  const sync = () => matchScene.syncUnits(0, 1, false, null);
  return { unit, matchScene, graveField, balls, sync };
}

describe('match drawing', () => {
  it('clear() takes away the balls, the death animations and the graves', () => {
    const { unit, matchScene, graveField, balls, sync } = setup();
    sync();
    expect(balls.children).toHaveLength(2); // the ball and its name tag

    unit.alive = false;
    matchScene.handleEvents([{ type: 'UNIT_DAMAGED', unitId: 'u1', killed: true, pos: unit.pos, amount: 100 } as never]);
    const grid = new VoxelGrid();
    grid.set(5, 9, 5, 1);
    graveField.add('u1', unit.pos, grid, 0, false);
    expect(graveField.root.children).toHaveLength(1);
    const graveClear = vi.spyOn(graveField, 'clear');

    matchScene.clear();

    expect(balls.children).toHaveLength(0);
    expect(graveClear).toHaveBeenCalled();
    expect(graveField.root.children).toHaveLength(0);
    // the next match makes its balls afresh, and this dead one is not still showing its X eyes
    sync();
    expect(balls.children).toHaveLength(2);
    const [ball] = balls.children;
    expect(ball.visible).toBe(false);
  });
});
