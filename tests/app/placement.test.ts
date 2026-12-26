import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { App } from '../../src/app/App';
import { createPlacement } from '../../src/app/Placement';
import { VoxelMaterial } from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

// A floor whose top is at y = 6, and a camera straight above (10.5, 10.5):
// a click in the middle of the canvas lands on the top face there.
const SPOT = { x: expect.closeTo(10.5, 2), y: expect.closeTo(6, 2), z: expect.closeTo(10.5, 2) };
const UP = { x: 0, y: 1, z: 0 };

function setup(selectedWeapon: string, forts: unknown = null) {
  const grid = new VoxelGrid();
  for (let x = 0; x <= 20; x++) {
    for (let z = 0; z <= 20; z++) {
      for (let y = 0; y <= 5; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
    }
  }
  const view = {
    grid,
    selectedWeapon,
    forts,
    activeTool: null,
    bridgeUsedThisTurn: false,
    waterLevel: 0,
    units: [],
    activeTeamIndex: 0,
    getLocalTeamIndex: () => 0,
    getViewerTeamIndex: () => null,
  };
  const session = {
    mode: 'local',
    view,
    fireAirstrike: vi.fn(() => true),
    fireNapalmStrike: vi.fn(() => true),
    fireSuperStrike: vi.fn(() => true),
    setHomingTarget: vi.fn(),
    executeTeleport: vi.fn(() => true),
    placeSteelBridge: vi.fn(() => true),
    fortBuild: vi.fn(() => true),
    fortUpgrade: vi.fn(() => true),
    fortRepair: vi.fn(() => true),
    drainEvents: () => [],
  };
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(10.5, 40, 10.5);
  camera.up.set(0, 0, -1);
  camera.lookAt(10.5, 0, 10.5);
  camera.updateMatrixWorld();
  const app = {
    modes: { session },
    controls: { isHumanActing: () => true, isShotgunMidBurst: () => false },
    diorama: {
      camera,
      canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }) },
      mesher: { syncDirtyChunks: () => {} },
    },
    camera: { setMode: () => {} },
    pointer: { at: null },
    effects: { setAirstrikePreview: () => {}, setTeleportPreview: () => {}, setBridgePreview: () => {} },
    matchHud: { setFortPlacementMode: () => {}, closeFortBuildTray: () => {} },
    fortRenderer: { setBuildPreview: () => {} },
  } as unknown as App;
  const placement = createPlacement(app);
  const click = () => placement.click(400, 300);
  const calls = () =>
    Object.entries(session).flatMap(([name, f]) => (vi.isMockFunction(f) && f.mock.calls.length ? [name] : []));
  return { placement, session, click, calls };
}

describe('placement clicks', () => {
  it('calls in an airstrike at the spot, along the turned run', () => {
    const t = setup('airstrike');
    t.placement.turn(1);
    expect(t.click()).toBe(true);
    expect(t.session.fireAirstrike).toHaveBeenCalledExactlyOnceWith(SPOT, Math.PI / 6);
    expect(t.calls()).toEqual(['fireAirstrike']);
  });

  it('lays a girder at the spot with the turned yaw and picked shape', () => {
    const t = setup('girder');
    t.placement.turn(1);
    t.placement.cycleBridge();
    expect(t.click()).toBe(true);
    expect(t.session.placeSteelBridge).toHaveBeenCalledExactlyOnceWith(SPOT, Math.PI / 6, 'ramp');
    expect(t.calls()).toEqual(['placeSteelBridge']);
  });

  it('teleports to the spot and the face that was hit', () => {
    const t = setup('teleport');
    expect(t.click()).toBe(true);
    expect(t.session.executeTeleport).toHaveBeenCalledExactlyOnceWith(SPOT, UP);
    expect(t.calls()).toEqual(['executeTeleport']);
  });

  it('builds on the fort slot under the click', () => {
    const slot = { id: 's1', x: 10.5, y: 6, z: 10.5, isKeep: false, destroyed: false, buildingId: null, ruinCooldown: 0, connectedTeams: [0] };
    const t = setup('bazooka', { slots: [slot], buildings: [], fortActionUsedThisTurn: false });
    t.placement.enterFort({ mode: 'build', kind: 'turret' });
    expect(t.click()).toBe(true);
    expect(t.session.fortBuild).toHaveBeenCalledExactlyOnceWith('s1', 'turret');
    expect(t.calls()).toEqual(['fortBuild']);
    expect(t.placement.fort).toBeNull();
  });

  it('leaves the click alone when nothing is being placed', () => {
    const t = setup('bazooka');
    expect(t.click()).toBe(false);
    expect(t.calls()).toEqual([]);
  });
});
