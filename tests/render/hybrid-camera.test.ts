import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { EDITOR_RAY_MAX_DIST, HybridCamera } from '../../src/render/HybridCamera';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  AIM_PITCH_MAX,
  GRID_X,
  GRID_Z,
  STRIP_SIZE_PRESETS,
  VoxelMaterial,
  type DisasterState,
  type MatchConfig,
  type MatchView,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import { raycastVoxels } from '../../src/sim/physics/VoxelRaycast';

function createFlatGrid(surfaceY = 14): VoxelGrid {
  const grid = new VoxelGrid();
  for (let x = 20; x < GRID_X - 20; x++) {
    for (let z = 20; z < GRID_Z - 20; z++) {
      for (let y = 0; y <= surfaceY; y++) {
        grid.set(x, y, z, y === surfaceY ? VoxelMaterial.GRASS : VoxelMaterial.ROCK);
      }
    }
  }
  return grid;
}

function onScreen(cam: THREE.PerspectiveCamera, p: { x: number; y: number; z: number }) {
  cam.updateMatrixWorld();
  const v = new THREE.Vector3(p.x, p.y, p.z).project(cam);
  return { x: v.x, y: v.y };
}

function createTestConfig(): MatchConfig {
  return {
    seed: 'camera-test',
    preset: 'canyon_mesa',
    biome: 'temperate',
    turnSeconds: 45,
    suddenDeathRound: 8,
    suddenDeathOneHp: false,
    crateIntervalTurns: 3,
    teams: [
      { name: 'Red', color: '#e63946', isCpu: false, cpuDifficulty: 'normal', nations: ['poland'] },
      { name: 'Blue', color: '#3a86ff', isCpu: false, cpuDifficulty: 'normal', nations: ['usa'] },
    ],
  };
}

describe('HybridCamera', () => {
  it('orbits smoothly around (64, 14, 64) at distance 92 in setup preview mode', () => {
    const grid = createFlatGrid(14);
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();

    hybrid.setSetupPreview(true);
    const res1 = hybrid.update(cam, null, grid, 0.5);
    expect(res1.activeUnitOpacity).toBe(1.0);

    const center = new THREE.Vector3(64, 14, 64);
    expect(cam.position.distanceTo(center)).toBeCloseTo(92, 1);

    const pos1 = cam.position.clone();
    hybrid.update(cam, null, grid, 1.0);
    expect(cam.position.distanceTo(center)).toBeCloseTo(92, 1);
    expect(cam.position.distanceTo(pos1)).toBeGreaterThan(1);
  });

  it('clamps tabletop zoom [16, 135] and pitch [0.18, 1.38] and toggles camera modes', () => {
    const grid = createFlatGrid(14);
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();

    expect(hybrid.mode).toBe('tabletop');
    hybrid.recenter({ x: 64, y: 15, z: 64 });

    hybrid.zoom(-500);
    hybrid.update(cam, null, grid, 0.016);
    expect(cam.position.distanceTo(new THREE.Vector3(64, 15, 64))).toBeCloseTo(16, 1);

    hybrid.zoom(500);
    hybrid.update(cam, null, grid, 0.016);
    expect(cam.position.distanceTo(new THREE.Vector3(64, 15, 64))).toBeCloseTo(135, 1);

    // Extreme pitch inputs stay within [0.18, 1.38]
    hybrid.orbit(0, -10000);
    hybrid.update(cam, null, grid, 0.016);
    const elevLow = Math.asin((cam.position.y - 15) / 135);
    expect(elevLow).toBeCloseTo(0.18, 2);

    hybrid.orbit(0, 10000);
    hybrid.update(cam, null, grid, 0.016);
    const elevHigh = Math.asin((cam.position.y - 15) / 135);
    expect(elevHigh).toBeCloseTo(1.38, 2);

    expect(hybrid.toggleMode()).toBe('behind');
    expect(hybrid.toggleMode()).toBe('fps');
    expect(hybrid.toggleMode()).toBe('tabletop');
  });

  it('auto-pans toward active unit on turn start and stops auto-pan after manual pan', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const active = engine.getActiveUnit()!;
    active.pos = { x: 96, y: 16, z: 96 };

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter({ x: 32, y: 15, z: 32 });

    // Auto-pan eases toward active unit during TURN_INTRO
    hybrid.update(cam, engine, grid, 0.016);
    const posStart = cam.position.clone();
    for (let i = 0; i < 40; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    const posAfterAutoPan = cam.position.clone();
    expect(posAfterAutoPan.distanceTo(posStart)).toBeGreaterThan(15);

    // Once user pans manually, auto-pan stops pulling back toward active unit
    hybrid.pan(250, 0);
    hybrid.update(cam, engine, grid, 1 / 60);
    const posAfterManualPan = cam.position.clone();
    for (let i = 0; i < 30; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    expect(cam.position.distanceTo(posAfterManualPan)).toBeLessThan(0.01);
  });

  it('Behind-the-Ball raycasts occlusion with 0.6 padding and fades ball to 0.35 when arm < 3.0', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';

    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 16.2, z: 64.5 };
    active.aimYaw = 0; // Facing +Z, so camera arm extends toward -Z
    active.aimPitch = 0;

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.toggleMode(); // 'behind'

    // Unobstructed sky behind ball -> full armDist (~11) and full opacity 1.0
    const openRes = hybrid.update(cam, engine, grid, 0.016);
    const pivot = new THREE.Vector3(active.pos.x, active.pos.y + 1.5, active.pos.z);
    expect(openRes.activeUnitOpacity).toBe(1.0);
    expect(cam.position.distanceTo(pivot)).toBeCloseTo(11, 1);

    // Build a solid stone wall 3 voxels behind the ball (at z = 61, back face at z = 62 -> dist ~2.5-3.1)
    for (let x = 60; x <= 68; x++) {
      for (let y = 14; y <= 26; y++) {
        grid.set(x, y, 61, VoxelMaterial.ROCK);
      }
    }

    const occludedRes = hybrid.update(cam, engine, grid, 0.016);
    const occludedDist = cam.position.distanceTo(pivot);
    expect(occludedDist).toBeLessThan(3.0);
    expect(occludedDist).toBeGreaterThanOrEqual(2.39);
    expect(occludedRes.activeUnitOpacity).toBe(0.35);
  });

  it('behind view: on a rope the camera glides in front of a wall that swings past, instead of jumping there', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';
    const active = engine.getActiveUnit()!;
    Object.assign(active, { pos: { x: 64, y: 20, z: 64 }, aimYaw: 0, aimPitch: 0 });
    engine.activeTool = { kind: 'rope' } as MatchEngine['activeTool'];
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.toggleMode(); // 'behind'
    hybrid.update(cam, engine, grid, 1 / 60);
    for (let x = 60; x <= 68; x++) for (let y = 14; y <= 40; y++) grid.set(x, y, 61, VoxelMaterial.ROCK);
    let most = 0;
    for (let i = 0; i < 30; i++) {
      const before = cam.position.clone();
      hybrid.update(cam, engine, grid, 1 / 60);
      most = Math.max(most, cam.position.distanceTo(before));
    }
    expect(most).toBeLessThan(2.5);
    expect(cam.position.z).toBeGreaterThan(61.9);
  });

  it('Action Follow-Cam tracks active projectiles during RESOLVING and applies decaying shake', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter({ x: 30, y: 15, z: 30 });

    engine.phase = 'RESOLVING';
    engine.projectiles.push({
      id: 'proj_1',
      weaponId: 'bazooka',
      ownerId: 't0_u0',
      pos: { x: 90, y: 28, z: 90 },
      vel: { x: 5, y: 2, z: 5 },
      fuse: 5,
      age: 0.2,
      bounces: false,
      windFactor: 1,
      blastRadius: 4.5,
      maxDamage: 45,
    });

    const beforePos = cam.position.clone();
    hybrid.update(cam, engine, grid, 0.016);
    for (let i = 0; i < 60; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    const afterFollowPos = cam.position.clone();
    expect(afterFollowPos.distanceTo(beforePos)).toBeGreaterThan(10);

    // Screen shake offsets camera position and decays back to zero
    const settledPos = cam.position.clone();
    hybrid.addShake(1.0);
    hybrid.update(cam, engine, grid, 0.016);
    const shakenPos = cam.position.clone();
    expect(shakenPos.distanceTo(settledPos)).toBeGreaterThan(0.05);

    // After sufficient time, shake decays completely
    for (let i = 0; i < 90; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    const postDecayA = cam.position.clone();
    hybrid.update(cam, engine, grid, 1 / 60);
    const postDecayB = cam.position.clone();
    expect(postDecayB.distanceTo(postDecayA)).toBeLessThan(0.05);
  });

  it.each([
    ['follows an opponent\'s live grenade', true, 'grenade', true],
    ['leaves dynamite alone, as before', true, 'dynamite', false],
  ] as const)('during RETREAT it %s', (_name, cpu, weaponId, follows) => {
    const grid = createFlatGrid(14);
    const config = createTestConfig();
    config.teams[0].isCpu = cpu;
    const engine = new MatchEngine(config, grid);
    engine.phase = 'RETREAT';
    engine.getActiveUnit()!.pos = { x: 30, y: 16, z: 30 };
    engine.projectiles.push({
      id: 'proj_1',
      weaponId,
      ownerId: engine.getActiveUnit()!.id,
      pos: { x: 90, y: 16, z: 90 },
      vel: { x: 0, y: 0, z: 0 },
      fuse: 3,
      age: 1,
      bounces: true,
      windFactor: 0,
      blastRadius: 4.5,
      maxDamage: 45,
    });
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter({ x: 30, y: 15, z: 30 });
    hybrid.update(cam, engine, grid, 1 / 60);
    const before = cam.position.clone();
    for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
    expect(cam.position.distanceTo(before) > 10).toBe(follows);
  });

  describe('your own shot lands', () => {
    function landed(mode: 'tabletop' | 'behind' | 'fps' = 'tabletop', followed = true) {
      const grid = createFlatGrid(14);
      const engine = new MatchEngine(createTestConfig(), grid);
      const active = engine.getActiveUnit()!;
      active.pos = { x: 40, y: 16, z: 40 };
      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybrid = new HybridCamera();
      hybrid.recenter(active.pos);
      hybrid.setMode(mode);
      const run = (seconds: number) => { for (let i = 0; i < Math.round(seconds * 60); i++) hybrid.update(cam, engine, grid, 1 / 60); };
      const hit = { x: 80, y: 15, z: 80 };
      if (followed) {
        engine.phase = 'RESOLVING';
        engine.projectiles.push({ id: 'p', weaponId: 'bazooka', ownerId: active.id, pos: { ...hit }, vel: { x: 0, y: 0, z: 0 }, fuse: 3, age: 1, bounces: false, windFactor: 0, blastRadius: 4, maxDamage: 45 });
        run(1);
        engine.projectiles.length = 0;
      } else {
        engine.phase = 'ACTING';
        run(0.1);
      }
      hybrid.focusExplosion(hit);
      engine.phase = 'RETREAT';
      const from = (p: { x: number; z: number }) => Math.hypot(hybrid.getTarget().x - p.x, hybrid.getTarget().z - p.z);
      return { engine, active, hybrid, hit, run, atHit: () => from(hit), atBall: () => from(active.pos) };
    }

    it('stays on the hit for a moment, then glides back to your ball', () => {
      const { run, atHit, atBall } = landed();
      run(1.3);
      expect(atHit()).toBeLessThan(1);
      run(0.4);
      expect(atBall()).toBeGreaterThan(15); // no whip
      run(1.2);
      expect(atBall()).toBeLessThan(1);
    });

    it('comes straight back once you move', () => {
      const { active, run, atBall } = landed();
      run(0.3);
      active.pos = { x: 40.5, y: 16, z: 40 };
      run(0.5);
      expect(atBall()).toBeLessThan(5);
    });

    it('recentring ends it, and so does sliding the view', () => {
      const { active, hybrid, run, atBall } = landed();
      run(0.3);
      hybrid.recenter(active.pos);
      run(0.3);
      expect(atBall()).toBeLessThan(0.5);

      const slid = landed();
      slid.run(0.3);
      slid.hybrid.pan(-300, 0);
      const there = slid.hybrid.getTarget();
      slid.run(0.5);
      expect(slid.hybrid.getTarget()).toEqual(there);
    });

    it('a grenade: stays with it while it rolls and on its explosion, or until you move', () => {
      const thrown = () => {
        const s = landed('tabletop', false);
        const grenade = { id: 'g', weaponId: 'grenade' as const, ownerId: s.active.id, pos: { ...s.hit }, vel: { x: 0, y: 0, z: 0 }, fuse: 3, age: 1, bounces: true, windFactor: 0, blastRadius: 4, maxDamage: 45 };
        s.engine.phase = 'RESOLVING';
        s.engine.projectiles.push(grenade);
        s.run(1);
        s.engine.phase = 'RETREAT'; // from its first bounce
        s.run(2);
        return s;
      };
      const wait = thrown();
      expect(wait.atHit()).toBeLessThan(1);
      wait.engine.projectiles.length = 0;
      wait.hybrid.focusExplosion(wait.hit);
      wait.run(1.3);
      expect(wait.atHit()).toBeLessThan(1);
      wait.run(1.6);
      expect(wait.atBall()).toBeLessThan(1);

      const walk = thrown();
      walk.active.pos = { x: 40.5, y: 16, z: 40 };
      walk.run(1);
      expect(walk.atBall()).toBeLessThan(1);
    });

    it('goes back to your ball even if you slid the view before firing', () => {
      const { engine, active, hybrid, hit, run, atBall } = landed('tabletop', false);
      engine.phase = 'ACTING';
      run(0.1);
      hybrid.panWorld(20, 0);
      run(0.1);
      hybrid.focusExplosion(hit);
      engine.phase = 'RETREAT';
      run(3);
      expect(active.alive).toBe(true);
      expect(atBall()).toBeLessThan(1);
    });

    it('an instant shot shows its hit from above, but not when you already look at it', () => {
      const above = landed('tabletop', false);
      above.run(1);
      expect(above.atHit()).toBeLessThan(2);
      const eye = landed('fps', false);
      eye.run(1);
      expect(eye.atBall()).toBeLessThan(0.1);
    });
  });

  it('a new ball: the view sets off gently instead of whipping across', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const [a, b] = engine.units;
    a.pos = { x: 40, y: 16, z: 40 };
    b.pos = { x: 80, y: 16, z: 64 };
    engine.activeUnitId = a.id;
    engine.phase = 'ACTING';
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter(a.pos);
    for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
    engine.activeUnitId = b.id;
    engine.phase = 'TURN_INTRO';
    let last = hybrid.getTarget();
    let fastest = 0;
    for (let i = 0; i < 66; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
      const t = hybrid.getTarget();
      fastest = Math.max(fastest, Math.hypot(t.x - last.x, t.z - last.z));
      last = t;
    }
    expect(fastest).toBeLessThan(2); // blocks a frame; 46.6 blocks away
    expect(Math.hypot(last.x - 80, last.z - 64)).toBeLessThan(1); // there before the turn starts
  });

  it("an enemy's far explosion: the view goes there, and back, without whipping", () => {
    const grid = createFlatGrid(14);
    const config = createTestConfig();
    config.teams[0].isCpu = true;
    const engine = new MatchEngine(config, grid);
    const active = engine.getActiveUnit()!;
    active.pos = { x: 40, y: 16, z: 40 };
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter(active.pos);
    engine.phase = 'RESOLVING';
    hybrid.update(cam, engine, grid, 1 / 60);
    hybrid.focusExplosion({ x: 80, y: 15, z: 64 });
    let last = hybrid.getTarget();
    let fastest = 0;
    let nearest = Infinity;
    for (let i = 0; i < 180; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
      const t = hybrid.getTarget();
      fastest = Math.max(fastest, Math.hypot(t.x - last.x, t.z - last.z));
      nearest = Math.min(nearest, Math.hypot(t.x - 80, t.z - 64));
      last = t;
    }
    expect(nearest).toBeLessThan(4);
    expect(fastest).toBeLessThan(2.2); // blocks a frame; at full speed from the start it is 5.1
    expect(Math.hypot(last.x - 40, last.z - 40)).toBeLessThan(1);
  });

  it('a fast-forwarded shell is still followed at 30 frames a second', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const active = engine.getActiveUnit()!;
    active.pos = { x: 20, y: 16, z: 64 };
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter(active.pos);
    engine.phase = 'RESOLVING';
    const shell = { id: 'p', weaponId: 'bazooka' as const, ownerId: active.id, pos: { x: 20, y: 20, z: 64 }, vel: { x: 50, y: 0, z: 0 }, fuse: 9, age: 1, bounces: false, windFactor: 0, blastRadius: 4, maxDamage: 45 };
    engine.projectiles.push(shell);
    for (let i = 0; i < 15; i++) {
      hybrid.update(cam, engine, grid, 1 / 30);
      shell.pos.x += (4 * 50) / 30;
    }
    expect(hybrid.getTarget().x).toBeGreaterThan(80); // the shell is at 120
  });

  it('behind view: a wall behind the ball does not push it under the weapon bar, and a blast does not swing the view', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';
    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 16.2, z: 64.5 };
    active.aimYaw = active.aimPitch = 0;
    for (let x = 50; x <= 80; x++) for (let y = 14; y <= 40; y++) grid.set(x, y, 59, VoxelMaterial.ROCK);
    const cam = new THREE.PerspectiveCamera(44, 1.6, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.toggleMode();
    hybrid.update(cam, engine, grid, 1 / 60);
    expect(cam.position.distanceTo(new THREE.Vector3(64.5, 17.7, 64.5))).toBeLessThan(5);
    expect(onScreen(cam, { x: 64.5, y: 15.3, z: 64.5 }).y).toBeGreaterThan(-0.62); // the weapon card starts at -0.6
    const before = cam.getWorldDirection(new THREE.Vector3());
    hybrid.addShake(0.9);
    let swing = 0;
    for (let i = 0; i < 30; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
      swing = Math.max(swing, before.angleTo(cam.getWorldDirection(new THREE.Vector3())));
    }
    expect((swing * 180) / Math.PI).toBeLessThan(6);
  });

  it.each([-0.6, 0, 0.6, 1.2])('behind view, aim %s: your ball stays clear of the weapon bar and the horizon in sight', (pitch) => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';
    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 16.2, z: 64.5 };
    active.aimYaw = 0;
    active.aimPitch = pitch;
    const cam = new THREE.PerspectiveCamera(44, 1.6, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.toggleMode();
    hybrid.update(cam, engine, grid, 1 / 60);
    const ball = onScreen(cam, active.pos);
    expect(ball.x).toBeCloseTo(0, 2);
    expect(ball.y).toBeGreaterThan(-0.4);
    expect(ball.y).toBeLessThan(-0.2);
    if (pitch >= 0) expect(onScreen(cam, { x: 64.5, y: cam.position.y, z: 400 }).y).toBeLessThan(0.9);
  });

  it('behind view: ground right behind the ball does not hide it, and the view holds still as you aim higher', () => {
    const grid = createFlatGrid(14);
    for (let x = 40; x <= 90; x++) for (let z = 40; z <= 62; z++) for (const y of [15, 16]) grid.set(x, y, z, VoxelMaterial.GRASS);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';
    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 16.2, z: 64.5 };
    active.aimYaw = 0;
    const cam = new THREE.PerspectiveCamera(44, 1.6, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.toggleMode();
    const heights = [0.3, 0.56, 1.2].map((pitch) => {
      active.aimPitch = pitch;
      for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const toEye = cam.position.clone().sub(new THREE.Vector3(active.pos.x, active.pos.y, active.pos.z));
      expect(raycastVoxels(grid, active.pos, toEye, toEye.length()).hit).toBe(false);
      expect(onScreen(cam, active.pos).y).toBeGreaterThan(-0.4); // still clear of the weapon bar
      return cam.position.y;
    });
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.1);
  });

  it('behind view: stays over a ledge while the way down would hide the ball, and drops in front of it when it must', () => {
    const grid = createFlatGrid(14);
    for (let x = 40; x <= 90; x++) for (let z = 40; z <= 61; z++) for (let y = 15; y <= 18; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';
    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 16.2, z: 65 };
    active.aimYaw = 0;
    const cam = new THREE.PerspectiveCamera(44, 1.6, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.toggleMode();
    let hidden = 0;
    const run = (pitch: number) => {
      active.aimPitch = pitch;
      hybrid.update(cam, engine, grid, 1 / 60);
      const toEye = cam.position.clone().sub(new THREE.Vector3(active.pos.x, active.pos.y, active.pos.z));
      if (raycastVoxels(grid, active.pos, toEye, toEye.length()).hit) hidden++;
      return toEye.length();
    };
    const heights: number[] = [];
    for (let pitch = -1.3; pitch < 1.2; pitch += 1.25 / 60) {
      run(pitch);
      heights.push(cam.position.y);
    }
    expect(Math.max(...heights.slice(40)) - Math.min(...heights.slice(40))).toBeLessThan(0.1);
    expect(run(1.2)).toBeGreaterThan(10);
    expect(hidden).toBe(0);
    // the ledge grows one block: the ball now shows from far higher, or from right in front of the rock
    for (let x = 40; x <= 90; x++) for (let z = 40; z <= 61; z++) grid.set(x, 19, z, VoxelMaterial.ROCK);
    for (let i = 0; i < 60; i++) run(1.2);
    expect(run(1.2)).toBeLessThan(5);
    expect(hidden).toBeLessThan(20);
  });

  it('FPS Aim mode positions camera at eye center, hides active ball/indicators, zooms FOV, and falls back on CPU turns', () => {
    const grid = createFlatGrid(14);
    const config = createTestConfig();
    config.teams[1].isCpu = true;
    const engine = new MatchEngine(config, grid);
    engine.phase = 'ACTING';

    const active = engine.getActiveUnit()!;
    active.pos = { x: 64.5, y: 16.2, z: 64.5 };
    active.aimYaw = 0;
    active.aimPitch = 0.2;

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 500);
    const hybrid = new HybridCamera();

    // Toggle straight into FPS and verify remembered non-FPS mode
    expect(hybrid.toggleFps()).toBe('fps');
    const fpsRes = hybrid.update(cam, engine, grid, 0.016);
    expect(fpsRes.fpsActive).toBe(true);
    expect(fpsRes.activeUnitOpacity).toBe(0);
    expect(fpsRes.hideActiveIndicators).toBe(true);
    expect(cam.position.x).toBeCloseTo(active.pos.x, 3);
    expect(cam.position.y).toBeCloseTo(active.pos.y + 0.35, 3);
    expect(cam.position.z).toBeCloseTo(active.pos.z, 3);
    expect(cam.fov).toBeCloseTo(55, 1);

    // Scroll zoom narrows FPS FOV down to sniper clamp (28°)
    hybrid.zoom(-100);
    hybrid.update(cam, engine, grid, 0.016);
    expect(cam.fov).toBeCloseTo(28, 1);

    // On CPU turns, FPS mode automatically falls back to Tabletop so camera never traps inside a CPU ball
    engine.activeTeamIndex = 1;
    const cpuUnit = engine.units.find((u) => u.teamIndex === 1)!;
    engine.activeUnitId = cpuUnit.id;
    const cpuRes = hybrid.update(cam, engine, grid, 0.016);
    expect(cpuRes.fpsActive).toBe(false);
    expect(cpuRes.activeUnitOpacity).toBe(1.0);
    expect(cam.fov).toBeCloseTo(44, 1);

    // Toggling FPS off restores remembered 'tabletop'
    expect(hybrid.toggleFps()).toBe('tabletop');
  });

  describe('sniper scope', () => {
    function scoped() {
      const grid = createFlatGrid(14);
      const engine = new MatchEngine(createTestConfig(), grid);
      engine.phase = 'ACTING';
      engine.selectedWeapon = 'sniper';
      engine.getActiveUnit()!.pos = { x: 64.5, y: 16.2, z: 64.5 };
      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 500);
      const hybrid = new HybridCamera();
      hybrid.setMode('behind');
      hybrid.toggleFps();
      const run = (seconds = 1 / 60) => { for (let i = 0; i < Math.round(seconds * 60); i++) hybrid.update(cam, engine, grid, 1 / 60); };
      const magnified = () => Math.tan((55 * Math.PI) / 360) / Math.tan((cam.fov * Math.PI) / 360);
      run();
      return { engine, cam, hybrid, run, magnified };
    }

    it('opens at 4x, zooms between 1x and 8x, and slows aiming to match', () => {
      const { hybrid, run, magnified } = scoped();
      for (const [wheel, zoom] of [[0, 4], [-500, 8], [500, 1]]) {
        hybrid.zoom(wheel);
        run();
        expect(hybrid.scopeZoom).toBeCloseTo(zoom);
        expect(magnified()).toBeCloseTo(zoom, 1);
        expect(hybrid.aimScale).toBeCloseTo(1 / zoom);
      }
    });

    it.each(['RETREAT', 'RESOLVING'] as const)('%s: stays on the hit for a moment, then gives back the earlier view', (phase) => {
      const { engine, hybrid, run, magnified } = scoped();
      engine.phase = phase;
      hybrid.focusExplosion({ x: 64, y: 16, z: 100 });
      run(0.5);
      expect(hybrid.scopeZoom).toBe(4);
      expect(magnified()).toBeCloseTo(4, 1);
      run(0.4);
      expect([hybrid.mode, hybrid.scopeZoom, hybrid.aimScale]).toEqual(['behind', null, 1]);
    });

    it('closes when the turn ends without a shot, so the next one does not start zoomed in', () => {
      const { engine, hybrid, run } = scoped();
      engine.phase = 'TURN_INTRO';
      run();
      expect([hybrid.mode, hybrid.scopeZoom]).toEqual(['behind', null]);
    });

    it('another weapon or a free look drops the zoom but stays in first person', () => {
      const { engine, cam, hybrid, run } = scoped();
      engine.selectedWeapon = 'bazooka';
      run();
      expect([hybrid.mode, hybrid.scopeZoom, hybrid.aimScale]).toEqual(['fps', null, 1]);
      expect(cam.fov).toBeCloseTo(55, 1);

      engine.selectedWeapon = 'sniper';
      run();
      expect(hybrid.scopeZoom).toBe(4);
      hybrid.freeLook = true;
      run();
      expect([hybrid.mode, hybrid.scopeZoom]).toEqual(['fps', null]);
    });
  });

  it('scales zoom limits and setup preview orbit to Large 256×80×256 board', () => {
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 600);
    const largeGrid = new VoxelGrid(256, 80, 256);
    const hybrid = new HybridCamera();
    hybrid.setBoardSize(256, 80, 256, 260, 175);
    hybrid.setSetupPreview(true);
    hybrid.update(cam, null, largeGrid, 0.016);
    expect(cam.position.distanceTo(new THREE.Vector3(128, 18, 128))).toBeCloseTo(175, 0);

    // Zoom max limit scales to 260 in tabletop mode
    hybrid.setSetupPreview(false);
    hybrid.recenter({ x: 200, y: 20, z: 200 });
    hybrid.zoom(500);
    hybrid.update(cam, null, largeGrid, 0.016);
    expect(cam.position.distanceTo(new THREE.Vector3(200, 20, 200))).toBeCloseTo(260, 1);
  });

  it('supports editor close zoom (MIN=14) and panWorld clamping', () => {
    const cam = new HybridCamera();
    const threeCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 600);
    const grid = new VoxelGrid(192, 72, 192);
    cam.setBoardSize(192, 72, 192, 195, 132);
    cam.setMinDistance(14);
    cam.recenter({ x: 96, y: 14, z: 96 });
    cam.zoom(-200);
    cam.panWorld(10, -5);
    cam.update(threeCam, null, grid, 0.016);
    const dist = threeCam.position.distanceTo(new THREE.Vector3(106, 14, 91));
    expect(dist).toBeCloseTo(14, 0);

    // Verify bounds clamping on minDistance [8..40], panWorld [0..boardSize]
    cam.setMinDistance(2); // clamps to 8
    cam.zoom(-200);
    cam.panWorld(500, -500); // clamps to (192, 0)
    cam.update(threeCam, null, grid, 0.016);
    expect(threeCam.position.distanceTo(new THREE.Vector3(192, 14, 0))).toBeCloseTo(8, 1);
  });

  it('supports Minecraft Creative Fly mode (seamless transition, 68deg FOV, WASD/Space/Shift flight, look pitch clamp)', () => {
    const cam = new HybridCamera();
    const threeCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 600);
    const grid = new VoxelGrid(128, 64, 128);
    cam.recenter({ x: 64, y: 16, z: 64 });
    cam.update(threeCam, null, grid, 0.016);

    // Enter Creative Fly -> starts 6 voxels above the pivot with 68° FOV
    cam.setEditorFlyMode(true);
    expect(cam.isEditorFlyMode()).toBe(true);
    cam.update(threeCam, null, grid, 0.016);
    expect(threeCam.fov).toBeCloseTo(68, 1);
    expect(cam.getEditorFlyPosition().y).toBeCloseTo(22, 1);

    // Move upward (+vertical) and forward across 5 ticks of 0.1s, verify fast speed scales distance
    const startY = cam.getEditorFlyPosition().y;
    for (let i = 0; i < 5; i++) cam.moveEditorFly(1, 0, 1, false, 0.1);
    const midY = cam.getEditorFlyPosition().y;
    expect(midY).toBeGreaterThan(startY + 10);

    for (let i = 0; i < 5; i++) cam.moveEditorFly(0, 0, -1, true, 0.1);
    expect(cam.getEditorFlyPosition().y).toBeLessThan(midY - 20);

    // Extreme look pitch clamps cleanly without flipping upside-down
    cam.lookEditorFly(0, -10000);
    cam.update(threeCam, null, grid, 0.016);
    const lookDir = new THREE.Vector3();
    threeCam.getWorldDirection(lookDir);
    expect(lookDir.y).toBeGreaterThan(0.95);
    expect(lookDir.y).toBeLessThan(1.0);

    // Exiting Creative Fly restores default 44° FOV and tabletop orbit
    cam.setEditorFlyMode(false);
    expect(cam.isEditorFlyMode()).toBe(false);
    cam.update(threeCam, null, grid, 0.016);
    expect(threeCam.fov).toBeCloseTo(44, 1);
  });

  it('fly starts near the ground looking at the pivot', () => {
    const cam = new HybridCamera();
    const threeCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 600);
    const grid = createFlatGrid(14);
    cam.recenter({ x: 64, y: 15, z: 64 });
    cam.update(threeCam, null, grid, 0.016);
    cam.setEditorFlyMode(true, grid);
    const p = cam.getEditorFlyPosition();
    expect(p.y).toBeGreaterThanOrEqual(18);
    expect(p.y).toBeLessThanOrEqual(23);
    expect(Math.hypot(p.x - 64, p.z - 64)).toBeGreaterThan(11);
    expect(Math.hypot(p.x - 64, p.z - 64)).toBeLessThan(13);
    cam.update(threeCam, null, grid, 0.016);
    const d = new THREE.Vector3();
    threeCam.getWorldDirection(d);
    expect(d.y).toBeLessThan(0);
    expect(d.x * (64 - p.x) + d.z * (64 - p.z)).toBeGreaterThan(0);
    expect(threeCam.fov).toBeCloseTo(68, 1);

    const tall = createFlatGrid(14);
    for (let y = 0; y <= 40; y++) tall.set(71, y, 73, VoxelMaterial.ROCK);
    const cam2 = new HybridCamera();
    cam2.recenter({ x: 64, y: 15, z: 64 });
    cam2.update(threeCam, null, tall, 0.016);
    cam2.setEditorFlyMode(true, tall);
    expect(cam2.getEditorFlyPosition().y).toBeGreaterThanOrEqual(44);
  });

  it('orbit view round-trips', () => {
    const cam = new HybridCamera();
    const threeCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 600);
    const grid = createFlatGrid(14);
    cam.recenter({ x: 50, y: 15, z: 70 });
    cam.orbit(100, 50);
    cam.zoom(-20);
    cam.update(threeCam, null, grid, 0.016);
    const a = threeCam.position.clone();
    const v = cam.getOrbitView();
    cam.resetOrbit();
    cam.recenter({ x: 10, y: 15, z: 10 });
    cam.setOrbitView(v);
    cam.update(threeCam, null, grid, 0.016);
    expect(threeCam.position.distanceTo(a)).toBeLessThan(1e-6);
  });

  it('setOrbitView clamps target and distance', () => {
    const cam = new HybridCamera();
    cam.setBoardSize(192, 72, 192, 195, 132);
    cam.setOrbitView({ target: { x: -50, y: 999, z: 1e6 }, distance: 1e6, yaw: 0, pitch: 0 });
    const v = cam.getOrbitView();
    expect(v.target.x).toBe(0);
    expect(v.target.z).toBe(192);
    expect(v.target.y).toBeLessThanOrEqual(72);
    expect(v.distance).toBeLessThanOrEqual(195);
    cam.setOrbitView({ target: { x: 10, y: 10, z: 10 }, distance: -5, yaw: 0, pitch: 0 });
    expect(cam.getOrbitView().distance).toBeGreaterThan(0);
  });

  it('tracks active hazard centroid during RESOLVING when no projectiles remain and respects fog visibility', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter({ x: 30, y: 15, z: 30 });
    hybrid.update(cam, engine, grid, 0.016);

    engine.phase = 'RESOLVING';
    engine.projectiles.length = 0;

    // Place a burning ember far from current camera target at (92, 16, 88)
    const mutableEmbers = engine.fireEmbers as unknown as Array<{
      id: string;
      ownerTeamIndex: number;
      pos: { x: number; y: number; z: number };
      vel: { x: number; y: number; z: number };
      life: number;
      maxLife: number;
      grounded: boolean;
      lastScorchedKey: string | null;
      burnCooldowns: Record<string, number>;
    }>;
    mutableEmbers.push({
      id: 'ember_cam_1',
      ownerTeamIndex: 0,
      pos: { x: 92, y: 16, z: 88 },
      vel: { x: 0, y: 0, z: 0 },
      life: 2.5,
      maxLife: 3.0,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: {},
    });

    const beforePos = cam.position.clone();
    for (let i = 0; i < 60; i++) {
      hybrid.update(cam, engine, grid, 1 / 60);
    }
    const afterPos = cam.position.clone();
    expect(afterPos.distanceTo(beforePos)).toBeGreaterThan(20);

    // With Fog of War enabled and hazard outside viewerTeam vision, camera does NOT pull to hidden hazard
    const fogConfig = createTestConfig();
    fogConfig.fogOfWar = true;
    fogConfig.fogVisionRadius = 15;
    fogConfig.teams[1].isCpu = true;
    const fogEngine = new MatchEngine(fogConfig, grid);
    fogEngine.units[0].pos = { x: 30, y: 16, z: 30 };
    fogEngine.units[1].pos = { x: 96, y: 16, z: 96 };
    fogEngine.fog.update(fogEngine.units, fogEngine.projectiles, fogEngine.waterLevel, 0);
    fogEngine.phase = 'RESOLVING';
    fogEngine.projectiles.length = 0;

    const fogEmbers = fogEngine.fireEmbers as unknown as typeof mutableEmbers;
    fogEmbers.push({
      id: 'ember_hidden',
      ownerTeamIndex: 1,
      pos: { x: 96, y: 16, z: 96 },
      vel: { x: 0, y: 0, z: 0 },
      life: 2.5,
      maxLife: 3.0,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: {},
    });

    const fogCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const fogHybrid = new HybridCamera();
    fogHybrid.recenter({ x: 30, y: 16, z: 30 });
    fogHybrid.update(fogCam, fogEngine, grid, 0.016);
    const fogStartPos = fogCam.position.clone();
    for (let i = 0; i < 40; i++) {
      fogHybrid.update(fogCam, fogEngine, grid, 1 / 60);
    }
    expect(fogCam.position.distanceTo(fogStartPos)).toBeLessThan(1.0);
  });

  it('engages non-destructive Winged Hussar Chase Cam from FPS mode with raycastVoxels terrain pull-in', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';

    const hussar = {
      id: 'crit_hussar_1',
      kind: 'hussar' as const,
      ownerId: 't0_u0',
      ownerTeamIndex: 0,
      pos: { x: 64.5, y: 26, z: 64.5 },
      vel: { x: 0, y: 0, z: 18 },
      yaw: 0, // Flying +Z, so chase eye wants z = 64.5 - 9 = 55.5, y = 29.5
      pitch: 0,
      age: 1.0,
      fuse: 8,
      grounded: false,
      flying: true,
      flightAge: 0.5,
      hopCooldown: 0,
      wallBounceCooldown: 0,
      blastRadius: 6,
      maxDamage: 75,
      knockbackStrength: 24,
    };
    (engine.activeCritters as unknown as Array<typeof hussar>).push(hussar);
    engine.activeTool = {
      kind: 'critter_control',
      critterId: hussar.id,
      critterKind: 'hussar',
    };

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.setMode('fps'); // Mode MUST NOT be mutated!

    const res = hybrid.update(cam, engine, grid, 0.016);
    expect(hybrid.mode).toBe('fps');
    expect(res.fpsActive).toBe(false);
    expect(res.activeUnitOpacity).toBe(1.0);
    expect(res.hideActiveIndicators).toBe(false);
    expect(cam.fov).toBeCloseTo(68, 1);
    expect(cam.position.x).toBeCloseTo(64.5, 1);
    expect(cam.position.y).toBeCloseTo(29.5, 1);
    expect(cam.position.z).toBeCloseTo(55.5, 1);

    // Place a solid stone cliff wall directly behind the flying Hussar at z = 60 (front face at z = 61)
    for (let x = 60; x <= 68; x++) {
      for (let y = 20; y <= 36; y++) {
        grid.set(x, y, 60, VoxelMaterial.ROCK);
      }
    }

    hybrid.update(cam, engine, grid, 0.016);
    expect(hybrid.mode).toBe('fps');
    // Camera must pull in front of the wall face (z = 61) with 0.6v padding -> z > 61.2
    expect(cam.position.z).toBeGreaterThan(61.2);
    expect(cam.position.z).toBeLessThan(64.5);

    // Exiting critter control restores mode behavior & non-chase FOV
    engine.activeTool = null;
    (engine.activeCritters as unknown as Array<typeof hussar>).length = 0;
    const afterRes = hybrid.update(cam, engine, grid, 0.016);
    expect(hybrid.mode).toBe('fps');
    expect(afterRes.fpsActive).toBe(true);
    expect(cam.fov).toBeCloseTo(55, 1);
  });

  it('tracks ground controlled Ram without mutating mode and prioritizes critters during RESOLVING', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';
    const active = engine.getActiveUnit()!;
    active.pos = { x: 30, y: 16, z: 30 };

    const ram = {
      id: 'crit_ram_1',
      kind: 'ram' as const,
      ownerId: 't0_u0',
      ownerTeamIndex: 0,
      pos: { x: 92, y: 16, z: 88 },
      vel: { x: 0, y: 0, z: 9 },
      yaw: 0,
      pitch: 0,
      age: 0.6,
      fuse: 7.4,
      grounded: true,
      flying: false,
      flightAge: 0,
      hopCooldown: 0.2,
      wallBounceCooldown: 0,
      blastRadius: 5,
      maxDamage: 65,
      knockbackStrength: 22,
    };
    const mutableCritters = engine.activeCritters as unknown as Array<typeof ram | Record<string, unknown>>;
    mutableCritters.push(ram);
    engine.activeTool = {
      kind: 'critter_control',
      critterId: ram.id,
      critterKind: 'ram',
    };

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.setMode('behind');
    hybrid.recenter({ x: 30, y: 15, z: 30 });
    hybrid.update(cam, null, grid, 0.016);
    const startPos = cam.position.clone();

    for (let i = 0; i < 45; i++) {
      const r = hybrid.update(cam, engine, grid, 1 / 60);
      expect(r.fpsActive).toBe(false);
      expect(r.hideActiveIndicators).toBe(false);
    }
    expect(hybrid.mode).toBe('behind');
    expect(cam.fov).toBeCloseTo(44, 1);
    expect(cam.position.distanceTo(startPos)).toBeGreaterThan(25);

    // RESOLVING phase: active critter focus takes priority over hazard focus when no projectiles remain
    engine.activeTool = null;
    mutableCritters.length = 0;
    engine.phase = 'RESOLVING';
    engine.projectiles.length = 0;
    mutableCritters.push({
      id: 'crit_falcon_1',
      kind: 'falcon',
      ownerId: 't0_u0',
      ownerTeamIndex: 0,
      pos: { x: 96, y: 30, z: 94 },
      vel: { x: 0, y: 0, z: 18 },
      yaw: 0,
      pitch: 0,
      age: 1.0,
      fuse: 9.0,
      grounded: false,
      flying: true,
      flightAge: 1.0,
      hopCooldown: 0,
      wallBounceCooldown: 0,
      blastRadius: 4.5,
      maxDamage: 55,
      knockbackStrength: 18,
    });
    (engine.fireEmbers as unknown as Array<Record<string, unknown>>).push({
      id: 'ember_low_prio',
      ownerTeamIndex: 0,
      pos: { x: 30, y: 16, z: 30 },
      vel: { x: 0, y: 0, z: 0 },
      life: 2.5,
      maxLife: 3.0,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: {},
    });

    const resCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const resHybrid = new HybridCamera();
    resHybrid.recenter({ x: 30, y: 16, z: 30 });
    resHybrid.update(resCam, null, grid, 0.016);
    const resStart = resCam.position.clone();

    for (let i = 0; i < 60; i++) {
      resHybrid.update(resCam, engine, grid, 1 / 60);
    }
    expect(resCam.position.distanceTo(resStart)).toBeGreaterThan(30);

    // Fog of War during RESOLVING: hidden enemy critter does NOT pull the camera
    const fogConfig = createTestConfig();
    fogConfig.fogOfWar = true;
    fogConfig.fogVisionRadius = 15;
    fogConfig.teams[1].isCpu = true;
    const fogEngine = new MatchEngine(fogConfig, grid);
    fogEngine.units[0].pos = { x: 30, y: 16, z: 30 };
    fogEngine.units[1].pos = { x: 96, y: 16, z: 96 };
    fogEngine.fog.update(fogEngine.units, fogEngine.projectiles, fogEngine.waterLevel, 0);
    fogEngine.phase = 'RESOLVING';
    fogEngine.projectiles.length = 0;
    (fogEngine.activeCritters as unknown as Array<Record<string, unknown>>).push({
      id: 'crit_enemy_fog',
      kind: 'bison',
      ownerId: 't1_u0',
      ownerTeamIndex: 1,
      pos: { x: 96, y: 16, z: 96 },
      vel: { x: 0, y: 0, z: 10 },
      yaw: 0,
      pitch: 0,
      age: 0.5,
      fuse: 5.5,
      grounded: true,
      flying: false,
      flightAge: 0,
      hopCooldown: 0.2,
      wallBounceCooldown: 0,
      blastRadius: 4.5,
      maxDamage: 55,
      knockbackStrength: 20,
    });

    const fogCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const fogHybrid = new HybridCamera();
    fogHybrid.recenter({ x: 30, y: 16, z: 30 });
    fogHybrid.update(fogCam, fogEngine, grid, 0.016);
    const fogStart = fogCam.position.clone();
    for (let i = 0; i < 40; i++) {
      fogHybrid.update(fogCam, fogEngine, grid, 1 / 60);
    }
    expect(fogCam.position.distanceTo(fogStart)).toBeLessThan(1.0);
  });

  it('resetOrbit restores default tabletop framing after editor close zoom or fly mode', () => {
    const grid = createFlatGrid(14);
    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.setMinDistance(14);
    hybrid.recenter({ x: 64, y: 15, z: 64 });
    hybrid.zoom(-200);
    hybrid.orbit(400, -1000);
    hybrid.update(cam, null, grid, 0.016);
    expect(cam.position.distanceTo(new THREE.Vector3(64, 15, 64))).toBeCloseTo(14, 1);

    hybrid.setMinDistance(16);
    hybrid.resetOrbit();
    hybrid.update(cam, null, grid, 0.016);
    expect(cam.position.distanceTo(new THREE.Vector3(64, 15, 64))).toBeCloseTo(24, 1);
    const elev = Math.asin((cam.position.y - 15) / 24);
    expect(elev).toBeCloseTo(0.58, 2);
  });

  it('lifts Tabletop camera clear of solid voxel hills so it never clips inside terrain', () => {
    const grid = createFlatGrid(14);
    // Build a tall hill directly where the tabletop camera would sit when looking from +Z/+X at low pitch
    for (let x = 64; x <= 105; x++) {
      for (let z = 64; z <= 105; z++) {
        for (let y = 14; y <= 34; y++) {
          grid.set(x, y, z, VoxelMaterial.GRASS);
        }
      }
    }

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter({ x: 64, y: 16, z: 64 });
    hybrid.zoom(-50); // distance = 16
    hybrid.orbit(0, -1000); // min pitch = 0.18 -> raw camY ~ 20, right inside the y<=34 hill
    hybrid.update(cam, null, grid, 0.016);

    expect(grid.isSolid(cam.position.x, cam.position.y, cam.position.z)).toBe(false);
    expect(cam.position.y).toBeGreaterThan(34);
  });

  it('does not jump up over something floating above the Tabletop camera', () => {
    const grid = createFlatGrid(14);
    for (let x = 64; x <= 105; x++) {
      for (let z = 64; z <= 105; z++) {
        for (let y = 44; y <= 46; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
    }

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
    const hybrid = new HybridCamera();
    hybrid.recenter({ x: 64, y: 16, z: 64 });
    hybrid.zoom(-50);
    hybrid.orbit(0, -1000); // raw camY ~ 20, well under the slab
    for (let i = 0; i < 60; i++) hybrid.update(cam, null, grid, 0.016);

    expect(cam.position.y).toBeLessThan(30);
  });

  it('exits FPS fallback on remote human turns when isLocalPlayerControllingTurn() is false', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';

    const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.15, 500);
    const hybrid = new HybridCamera();
    hybrid.toggleFps();

    const remoteView: MatchView = {
      config: engine.config,
      grid: engine.grid,
      fog: engine.fog,
      phase: engine.phase,
      roundNumber: engine.roundNumber,
      turnCount: engine.turnCount,
      waterLevel: engine.waterLevel,
      suddenDeathActive: engine.suddenDeathActive,
      wind: engine.wind,
      teams: engine.teams,
      units: engine.units,
      projectiles: engine.projectiles,
      mines: engine.mines,
      crates: engine.crates,
      fireEmbers: engine.fireEmbers,
      gasClouds: engine.gasClouds,
      activeCritters: engine.activeCritters,
      activeDisasters: engine.activeDisasters,
      forts: null,
      activeTeamIndex: engine.activeTeamIndex,
      activeUnitId: engine.activeUnitId,
      turnTimer: engine.turnTimer,
      retreatTimer: engine.retreatTimer,
      selectedWeapon: engine.selectedWeapon,
      fuseSeconds: engine.fuseSeconds,
      isCharging: engine.isCharging,
      chargeRatio: engine.chargeRatio,
      shotgunShotsLeft: engine.shotgunShotsLeft,
      ropeLatchesLeft: engine.ropeLatchesLeft,
      activeTool: engine.activeTool,
      jetpackUsedThisTurn: engine.jetpackUsedThisTurn,
      pogoUsedThisTurn: engine.pogoUsedThisTurn,
      bridgeUsedThisTurn: engine.bridgeUsedThisTurn,
      parachuteUsedThisTurn: engine.parachuteUsedThisTurn,
      parachuteArmed: engine.parachuteArmed,
      lowGravityActive: engine.lowGravityActive,
      lowGravityUsedThisTurn: engine.lowGravityUsedThisTurn,
      damageMultiplier: engine.damageMultiplier,
      doubleDamageUsedThisTurn: engine.doubleDamageUsedThisTurn,
      radarScan: engine.radarScan,
      homingTarget: engine.homingTarget,
      winnerTeamIndex: engine.winnerTeamIndex,
      isDraw: engine.isDraw,
      stats: engine.stats,
      getActiveUnit: () => engine.getActiveUnit(),
      getTeamTotalHp: (idx) => engine.getTeamTotalHp(idx),
      getViewerTeamIndex: () => 1,
      getHazardFocusPoint: () => engine.getHazardFocusPoint(),
      getControlledCritter: () => engine.getControlledCritter(),
      getCritterFocusPoint: () => engine.getCritterFocusPoint(),
      getDisasterFocusPoint: () => engine.getDisasterFocusPoint(),
      getFortFocusPoint: () => null,
      validateTeleportTarget: (hp, hn, vt) => engine.validateTeleportTarget(hp, hn, vt),
      getLocalTeamIndex: () => 1,
      isLocalPlayerControllingTurn: () => false,
    };

    const res = hybrid.update(cam, remoteView, grid, 0.016);
    expect(res.fpsActive).toBe(false);
    expect(res.activeUnitOpacity).toBe(1.0);
    expect(cam.fov).toBeCloseTo(44, 1);
  });

  describe('Free look', () => {
    function setup(mode: 'tabletop' | 'behind' | 'fps') {
      const grid = createFlatGrid(14);
      const engine = new MatchEngine(createTestConfig(), grid);
      const active = engine.getActiveUnit()!;
      active.pos = { x: 64, y: 16, z: 64 };
      active.aimYaw = 0;
      active.aimPitch = 0;
      engine.phase = 'ACTING';
      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybrid = new HybridCamera();
      hybrid.recenter(active.pos);
      hybrid.setMode(mode);
      const run = (n = 1) => { for (let i = 0; i < n; i++) hybrid.update(cam, engine, grid, 1 / 60); };
      const heading = () => { const d = cam.getWorldDirection(new THREE.Vector3()); return { yaw: Math.atan2(d.x, d.z), pitch: Math.asin(d.y) }; };
      run();
      hybrid.freeLook = true;
      return { engine, active, cam, hybrid, run, heading };
    }

    it.each(['behind', 'fps'] as const)('%s: turns the view, never the aim, and comes back when it ends', (mode) => {
      const { active, hybrid, run, heading } = setup(mode);
      const before = heading();
      hybrid.look(250, 60); // mouse right and down: look right (yaw falls) and lower
      run();
      expect(heading().yaw).toBeCloseTo(before.yaw - 1.5, 1);
      run(120); // and it holds while it is on
      expect(heading().yaw).toBeCloseTo(before.yaw - 1.5, 1);
      expect(heading().pitch).toBeLessThan(before.pitch - 0.2);
      expect([active.aimYaw, active.aimPitch]).toEqual([0, 0]);
      hybrid.freeLook = false;
      run(60);
      expect(heading().yaw).toBeCloseTo(before.yaw, 2);
      expect(heading().pitch).toBeCloseTo(before.pitch, 2);
    });

    it('first person: pushing past straight up does not wind up', () => {
      const { hybrid, run, heading } = setup('fps');
      for (let i = 0; i < 50; i++) { hybrid.look(0, -100); run(); }
      const top = heading().pitch;
      expect(top).toBeGreaterThan(1.3);
      hybrid.look(0, 50);
      run();
      expect(heading().pitch).toBeLessThan(top - 0.25);
    });

    it.each(['tabletop', 'behind'] as const)('%s: circles the ball, which stays mid-screen, even with a high aim', (mode) => {
      const { active, cam, hybrid, run } = setup(mode);
      active.aimPitch = 1.2;
      run(60);
      const from = cam.position.clone();
      for (let i = 0; i < 40; i++) { hybrid.look(8, 2); run(); }
      const seen = new THREE.Vector3(active.pos.x, active.pos.y, active.pos.z).project(cam);
      expect(Math.hypot(seen.x, seen.y)).toBeLessThan(0.05);
      expect(cam.position.distanceTo(from)).toBeGreaterThan(10);
    });

    it('turn: left is positive and circles the ball', () => {
      const { active, cam, hybrid, run, heading } = setup('tabletop');
      hybrid.freeLook = false;
      const before = heading().yaw;
      hybrid.turn(0.5);
      run();
      expect(heading().yaw).toBeCloseTo(before + 0.5, 2);
      const seen = new THREE.Vector3(active.pos.x, active.pos.y, active.pos.z).project(cam);
      expect(Math.hypot(seen.x, seen.y)).toBeLessThan(0.02);
    });

    it('turn in the behind view holds while the key is down, then eases back to the aim', () => {
      const { active, hybrid, run, heading } = setup('behind');
      hybrid.freeLook = false;
      const before = heading().yaw;
      for (let i = 0; i < 30; i++) { hybrid.turn(0.03); run(); }
      expect(heading().yaw).toBeCloseTo(before + 0.9, 1);
      expect(active.aimYaw).toBe(0);
      run(60);
      expect(heading().yaw).toBeCloseTo(before, 2);
    });

    it('first person follows the aim all the way to its steepest', () => {
      const { active, hybrid, run, heading } = setup('fps');
      hybrid.freeLook = false;
      active.aimPitch = AIM_PITCH_MAX;
      run();
      expect(heading().pitch).toBeCloseTo(AIM_PITCH_MAX, 3);
    });

    it('behind: never goes to a ball the viewer cannot see', () => {
      const { engine, active, cam, hybrid, run } = setup('behind');
      const before = hybrid.getTarget();
      active.pos = { x: 90, y: 16, z: 30 };
      vi.spyOn(engine.fog, 'isUnitVisibleToTeam').mockReturnValue(false);
      run(60);
      expect(hybrid.getTarget()).toEqual(before);
      expect(cam.position.distanceTo(new THREE.Vector3(90, 16, 30))).toBeGreaterThan(20);
    });

    it('a new ball starts out looking along its own aim', () => {
      const { engine, active, hybrid, run, heading } = setup('behind');
      hybrid.look(250, 0);
      run();
      const next = engine.units.find((u) => u.id !== active.id && u.teamIndex === active.teamIndex) ?? engine.units.find((u) => u.id !== active.id)!;
      next.pos = { x: 70, y: 16, z: 64 };
      next.aimYaw = 1;
      next.aimPitch = 0;
      engine.activeUnitId = next.id;
      run();
      expect(heading().yaw).toBeCloseTo(1, 2);
    });
  });

  describe('Tabletop follow', () => {
    function setup(cfg: MatchConfig = createTestConfig()) {
      const grid = createFlatGrid(14);
      const engine = new MatchEngine(cfg, grid);
      const active = engine.getActiveUnit()!;
      active.pos = { x: 64, y: 16, z: 64 };
      engine.phase = 'ACTING';
      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybrid = new HybridCamera();
      hybrid.recenter(active.pos);
      for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
      return { grid, engine, active, cam, hybrid };
    }

    it('free target: stays put when the ball moves; follows again once it is off', () => {
      const { grid, engine, active, cam, hybrid } = setup();
      hybrid.panByInput(1, 0, 0.5);
      hybrid.setFreeTarget(true);
      const panned = hybrid.getTarget();
      active.pos = { x: 67, y: 16, z: 64 };
      for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(Math.abs(hybrid.getTarget().x - panned.x)).toBeLessThan(1e-6);
      expect(Math.abs(hybrid.getTarget().z - panned.z)).toBeLessThan(1e-6);
      hybrid.setFreeTarget(false);
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(Math.abs(hybrid.getTarget().x - 67)).toBeLessThan(0.5);
      expect(Math.abs(hybrid.getTarget().z - 64)).toBeLessThan(0.5);
    });

    it('raises its pitch until terrain no longer hides your ball, keeps the zoom, holds still at rest', () => {
      const { grid, engine, cam, hybrid } = setup();
      const ridge = (m: VoxelMaterial) => { for (let x = 20; x < 108; x++) for (let z = 70; z <= 73; z++) for (let y = 15; y <= 24; y++) grid.set(x, y, z, m); };
      ridge(VoxelMaterial.ROCK); // blocks pitch 0.58; 0.88 clears
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const top = { x: 64, y: 17, z: 64 };
      const d = cam.position.clone().sub(new THREE.Vector3(64, 17, 64));
      expect(raycastVoxels(grid, top, { x: d.x, y: d.y, z: d.z }, d.length()).hit).toBe(false);
      expect(cam.position.distanceTo(new THREE.Vector3(64, 16, 64))).toBeCloseTo(24, 1);
      const rest = cam.position.clone();
      for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(cam.position.distanceTo(rest)).toBeLessThan(1e-3);
      ridge(VoxelMaterial.AIR);
      for (let i = 0; i < 180; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(Math.asin((cam.position.y - 16) / 24)).toBeCloseTo(0.58, 2);
    });

    it('does not raise for a ball under a roof', () => {
      const { grid, engine, cam, hybrid } = setup();
      for (let x = 54; x <= 74; x++) for (let z = 54; z <= 74; z++) grid.set(x, 22, z, VoxelMaterial.ROCK);
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(Math.asin((cam.position.y - 16) / 24)).toBeCloseTo(0.58, 2);
    });

    it('the editor view never keeps a match sight lift', () => {
      const { grid, engine, cam, hybrid } = setup();
      for (let x = 20; x < 108; x++) for (let z = 70; z <= 73; z++) for (let y = 15; y <= 24; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      hybrid.recenter({ x: 64, y: 16, z: 64 }); // editor entry from a menu
      for (let i = 0; i < 2; i++) hybrid.update(cam, null, grid, 1 / 60);
      const v = hybrid.getOrbitView();
      expect(Math.asin((cam.position.y - v.target.y) / v.distance)).toBeCloseTo(v.pitch, 2);
    });

    const blockRidge = (grid: VoxelGrid) => { for (let x = 20; x < 108; x++) for (let z = 70; z <= 73; z++) for (let y = 15; y <= 24; y++) grid.set(x, y, z, VoxelMaterial.ROCK); };
    const effPitch = (cam: THREE.PerspectiveCamera, target: { y: number }, dist: number) => Math.asin((cam.position.y - target.y) / dist);

    it('a downward pitch drag behind a ridge sticks instead of snapping back and winding the stored pitch down', () => {
      const { grid, engine, cam, hybrid } = setup();
      blockRidge(grid);
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      for (let i = 0; i < 40; i++) { hybrid.orbit(0, -5); hybrid.update(cam, engine, grid, 1 / 60); }
      expect(hybrid.getOrbitView().pitch).toBeGreaterThan(0.6);
    });

    it('a pan holds the sight lift instead of tilting the view down', () => {
      const { grid, engine, cam, hybrid } = setup();
      blockRidge(grid);
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const before = effPitch(cam, hybrid.getOrbitView().target, hybrid.getOrbitView().distance);
      hybrid.pan(5, 0);
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const v = hybrid.getOrbitView();
      expect(effPitch(cam, v.target, v.distance)).toBeGreaterThan(before - 0.05);
    });

    it('never holds the sight lift when the active ball is hidden from the viewer', () => {
      const { grid, engine, cam, hybrid } = setup();
      blockRidge(grid);
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      vi.spyOn(engine.fog, 'isUnitVisibleToTeam').mockReturnValue(false);
      hybrid.pan(5, 0);
      for (let i = 0; i < 240; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const v = hybrid.getOrbitView();
      expect(effPitch(cam, v.target, v.distance)).toBeCloseTo(v.pitch, 2);
    });

    // a 1x1 roofless shaft, 25 voxels deep: every pitch up to MAX_PITCH hits a wall
    const carveShaft = (grid: VoxelGrid) => {
      for (let x = 50; x <= 78; x++) for (let z = 50; z <= 78; z++) for (let y = 15; y <= 40; y++) grid.set(x, y, z, y >= 16 && x === 64 && z === 64 ? VoxelMaterial.AIR : VoxelMaterial.ROCK);
    };

    it('a ball at the bottom of a deep roofless shaft is sightBlocked, with no sight lift', () => {
      const { grid, engine, cam, hybrid } = setup();
      carveShaft(grid);
      hybrid.zoom(50 * Math.log(72 / 24)); // keeps the original 72 distance so the orbit eye stays above the rock and the shaft geometry is unchanged
      for (let i = 0; i < 120; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(hybrid.sightBlocked).toBe(true);
      expect(effPitch(cam, hybrid.getOrbitView().target, hybrid.getOrbitView().distance)).toBeCloseTo(hybrid.getOrbitView().pitch, 2);
    });

    it('an open-field ball is not sightBlocked', () => {
      const { grid, engine, cam, hybrid } = setup();
      for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(hybrid.sightBlocked).toBe(false);
    });

    it('a hidden ball is never sightBlocked', () => {
      const { grid, engine, cam, hybrid } = setup();
      carveShaft(grid);
      for (let i = 0; i < 60; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(hybrid.sightBlocked).toBe(true);
      vi.spyOn(engine.fog, 'isUnitVisibleToTeam').mockReturnValue(false);
      hybrid.pan(5, 0);
      hybrid.update(cam, engine, grid, 1 / 60);
      expect(hybrid.sightBlocked).toBe(false);
    });

    it('keeps following your ball after you rotate the view', () => {
      const { grid, engine, active, cam, hybrid } = setup();
      hybrid.orbit(150, -50); // yaw ~ -0.25: the camera looks along -z, so +x walking crosses the screen
      for (let i = 0; i < 90; i++) {
        active.pos = { x: active.pos.x + 0.2, y: active.pos.y, z: active.pos.z };
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const p = onScreen(cam, active.pos);
      expect(Math.abs(p.x)).toBeLessThan(0.1);
      expect(Math.abs(p.y)).toBeLessThan(0.1);
    });

    it('re-follows a slow walk at any refresh rate (distance since the pan)', () => {
      const { grid, engine, active, cam, hybrid } = setup();
      hybrid.pan(400, 0);
      hybrid.update(cam, engine, grid, 1 / 240);
      for (let i = 0; i < 240; i++) {
        // 1 u/s at 240 Hz: 0.0042 per frame, under the old 0.01 per-frame epsilon
        active.pos = { x: active.pos.x + 1 / 240, y: active.pos.y, z: active.pos.z };
        hybrid.update(cam, engine, grid, 1 / 240);
      }
      for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const p = onScreen(cam, active.pos);
      expect(Math.abs(p.x)).toBeLessThan(0.1);
      expect(Math.abs(p.y)).toBeLessThan(0.1);
    });

    it.each(['ACTING', 'RETREAT'] as const)('walking after a pan brings the camera back to your ball (%s)', (phase) => {
      const { grid, engine, active, cam, hybrid } = setup();
      engine.phase = phase;
      hybrid.pan(400, 0);
      for (let i = 0; i < 30; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(Math.abs(onScreen(cam, active.pos).x)).toBeGreaterThan(0.2); // the pan moved the view off the ball
      for (let i = 0; i < 60; i++) {
        active.pos = { x: active.pos.x + 0.1, y: active.pos.y, z: active.pos.z };
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
      const p = onScreen(cam, active.pos);
      expect(Math.abs(p.x)).toBeLessThan(0.1);
      expect(Math.abs(p.y)).toBeLessThan(0.1);
    });

    it('holds a pan while your ball stands still', () => {
      const { grid, engine, cam, hybrid } = setup();
      hybrid.pan(400, 0);
      hybrid.update(cam, engine, grid, 1 / 60);
      const held = cam.position.clone();
      for (let i = 0; i < 90; i++) hybrid.update(cam, engine, grid, 1 / 60);
      expect(cam.position.distanceTo(held)).toBeLessThan(0.01);
    });

    it('holds a pan on a turn you do not control even when the ball moves', () => {
      const base = createTestConfig();
      const { grid, engine, active, cam, hybrid } = setup({
        ...base,
        teams: base.teams.map((t) => ({ ...t, isCpu: true })),
      });
      hybrid.pan(400, 0);
      hybrid.update(cam, engine, grid, 1 / 60);
      const held = cam.position.clone();
      for (let i = 0; i < 60; i++) {
        active.pos = { x: active.pos.x + 0.1, y: active.pos.y, z: active.pos.z };
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      expect(cam.position.distanceTo(held)).toBeLessThan(0.01);
    });
  });

  describe('editor orbit', () => {
    const setup = () => {
      const cam = new HybridCamera();
      const three = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      return { cam, three, grid: createFlatGrid(14) };
    };

    it('followGround eases target.y toward the ground, or water outside the land, as the view travels', () => {
      const { cam, grid } = setup();
      cam.recenter({ x: 64, y: 40, z: 64 });
      cam.followGround(grid, 6, 1 / 60);
      const travel = (frames: number): void => {
        for (let i = 0; i < frames; i++) {
          cam.panByInput(1, 0, 1 / 60);
          cam.followGround(grid, 6, 1 / 60);
        }
      };
      travel(1);
      expect(Math.abs(cam.getTarget().y - 40)).toBeLessThan(3);
      travel(120);
      expect(Math.abs(cam.getTarget().y - 15)).toBeLessThan(1);
      travel(600); // 20 blocks out to sea
      expect(Math.abs(cam.getTarget().y - 6)).toBeLessThan(1);
    });

    it('followGround leaves a view that stays put alone when something is built under it', () => {
      const { cam, grid } = setup();
      cam.recenter({ x: 64, y: 15, z: 64 });
      cam.followGround(grid, 6, 1 / 60);
      for (let y = 15; y < 35; y++) grid.set(64, y, 64, VoxelMaterial.BRICK);
      for (let i = 0; i < 120; i++) cam.followGround(grid, 6, 1 / 60);
      expect(cam.getTarget().y).toBe(15);
    });

    it('squareUp goes to the nearest side, then a quarter turn at a time', () => {
      const { cam } = setup();
      const view = cam.getOrbitView();
      cam.setOrbitView({ ...view, yaw: 1.3 });
      const yaws = [0, 1, 2, 3].map(() => {
        cam.squareUp();
        return cam.getOrbitView().yaw / (Math.PI / 2);
      });
      expect(yaws.map((q) => ((Math.round(q) % 4) + 4) % 4)).toEqual([1, 2, 3, 0]);
      for (const q of yaws) expect(q).toBeCloseTo(Math.round(q), 6);
    });

    it('zoomToward keeps the focus fixed on screen, clamps, and ignores a null focus pivot move', () => {
      const { cam, three, grid } = setup();
      cam.recenter({ x: 64, y: 15, z: 64 });
      cam.update(three, null, grid, 0);
      const focus = { x: 80, y: 15, z: 70 };
      const p0 = onScreen(three, focus);
      cam.zoomToward(0.75, focus);
      cam.update(three, null, grid, 0);
      const p1 = onScreen(three, focus);
      expect(Math.abs(p1.x - p0.x)).toBeLessThan(1e-3);
      expect(Math.abs(p1.y - p0.y)).toBeLessThan(1e-3);
      const t = cam.getTarget();
      expect(three.position.distanceTo(new THREE.Vector3(t.x, t.y, t.z))).toBeCloseTo(18, 3);

      cam.zoomToward(0.5, null);
      expect(cam.getTarget()).toEqual(t);
      cam.zoomToward(Number.NaN, focus);
      expect(cam.getTarget()).toEqual(t);
      cam.zoomToward(0.001, focus);
      cam.update(three, null, grid, 0);
      const t2 = cam.getTarget();
      expect(three.position.distanceTo(new THREE.Vector3(t2.x, t2.y, t2.z))).toBeCloseTo(16, 3);
    });

    it('zoomToward clamps the pivot height like setOrbitView', () => {
      const { cam, grid } = setup();
      cam.recenter({ x: 64, y: 15, z: 64 });
      cam.zoomToward(0.5, { x: 64, y: 500, z: 64 });
      expect(cam.getTarget().y).toBeLessThanOrEqual(Math.max(8, grid.sizeY - 8));
      cam.zoomToward(0.5, { x: 64, y: -100, z: 64 });
      expect(cam.getTarget().y).toBeGreaterThanOrEqual(2);
    });

    it('panByInput moves max(8, 0.65*distance) units per second along the heading', () => {
      const { cam, three, grid } = setup();
      const moved = (fn: () => void) => {
        const a = cam.getTarget();
        fn();
        const b = cam.getTarget();
        return Math.hypot(b.x - a.x, b.z - a.z);
      };
      cam.recenter({ x: 64, y: 15, z: 64 });
      cam.update(three, null, grid, 0);
      expect(moved(() => cam.panByInput(1, 0, 0.1))).toBeCloseTo(1.56, 2);
      cam.zoom(50 * Math.log(16 / 24)); // distance 24 -> 16
      expect(moved(() => cam.panByInput(1, 0, 0.1))).toBeCloseTo(1.04, 2);
      cam.setMinDistance(8);
      cam.zoom(-100);
      expect(moved(() => cam.panByInput(1, 0, 0.1))).toBeCloseTo(0.8, 2);
    });

    it('eases the lift over hills, never inside terrain', () => {
      const { cam, three, grid } = setup();
      for (let x = 0; x < grid.sizeX; x++)
        for (let z = 100; z < grid.sizeZ; z++)
          for (let y = 0; y <= 34; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      cam.zoom(50 * Math.log(22 / 24)); // distance 22
      cam.orbit(0, -1000);
      const step = () => {
        cam.update(three, null, grid, 0.016);
        expect(grid.isSolid(three.position.x, three.position.y, three.position.z)).toBe(false);
      };
      cam.recenter({ x: 40, y: 16, z: 79 });
      for (let i = 0; i < 10; i++) step();
      expect(three.position.y).toBeGreaterThan(21);
      for (let i = 0; i < 60; i++) step();
      cam.recenter({ x: 40, y: 16, z: 60 });
      step();
      const raw = 16 + Math.sin(0.18) * 22;
      expect(three.position.y).toBeGreaterThan(raw + 10);
      for (let i = 0; i < 125; i++) step();
      expect(Math.abs(three.position.y - raw)).toBeLessThan(0.5);
    });
  });

  describe('Wave 4 disaster camera focus & meteor exclusion', () => {
    function makeDisaster(overrides: Partial<DisasterState>): DisasterState {
      return {
        id: 'd_cam_1',
        kind: 'obelisk',
        ownerId: 't0_u0',
        ownerTeamIndex: 0,
        phase: 'falling',
        timer: 0,
        age: 0.1,
        target: { x: 96, y: 15, z: 96 },
        pos: { x: 96, y: 30, z: 96 },
        vel: { x: 0, y: -30, z: 0 },
        slamsLeft: 6,
        tickTimer: 0,
        meteorsLeft: 0,
        meteorTargets: [],
        remainingCap: {},
        burnCooldowns: {},
        carveFloorY: 0,
        ...overrides,
      };
    }

    it('excludes isMeteor projectiles from projectile centroid and pulls back onto island center during meteor_barrage', () => {
      const grid = createFlatGrid(14);
      const engine = new MatchEngine(createTestConfig(), grid);
      engine.phase = 'RESOLVING';
      engine.projectiles.push(
        {
          id: 'm1',
          weaponId: 'meteor_barrage',
          ownerId: 't0_u0',
          pos: { x: 118, y: 40, z: 118 },
          vel: { x: 0, y: -30, z: 0 },
          fuse: 8,
          age: 0.2,
          bounces: false,
          windFactor: 0,
          blastRadius: 4.5,
          maxDamage: 45,
          isMeteor: true,
        },
        {
          id: 'm2',
          weaponId: 'meteor_barrage',
          ownerId: 't0_u0',
          pos: { x: 120, y: 38, z: 120 },
          vel: { x: 0, y: -30, z: 0 },
          fuse: 8,
          age: 0.3,
          bounces: false,
          windFactor: 0,
          blastRadius: 4.5,
          maxDamage: 45,
          isMeteor: true,
        },
      );
      (engine.activeDisasters as unknown as DisasterState[]).push(
        makeDisaster({
          id: 'd_barrage',
          kind: 'meteor_barrage',
          phase: 'barrage',
          target: { x: 64, y: 18, z: 64 },
          pos: { x: 64, y: 18, z: 64 },
          meteorsLeft: 8,
        }),
      );

      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybrid = new HybridCamera();
      hybrid.recenter({ x: 24, y: 16, z: 24 });
      hybrid.zoom(-35); // zoom close first (~37v) so we can verify pull-back during barrage
      hybrid.update(cam, null, grid, 0.016);
      const startDist = cam.position.distanceTo(new THREE.Vector3(24, 16, 24));
      expect(startDist).toBeLessThan(50);

      for (let i = 0; i < 120; i++) {
        hybrid.update(cam, engine, grid, 1 / 60);
      }

      // Camera looks at island center (64, 18, 64), NOT whipped to corner meteors (119, 39, 119)
      const islandCenter = new THREE.Vector3(64, 18, 64);
      const centerOnScreen = onScreen(cam, islandCenter);
      expect(Math.abs(centerOnScreen.x)).toBeLessThan(0.15);
      expect(Math.abs(centerOnScreen.y)).toBeLessThan(0.15);

      // Camera pulled back smoothly toward >= setupDistance * 0.95 (~87.4)
      expect(cam.position.distanceTo(islandCenter)).toBeGreaterThan(80);
    });

    it('restores camera zoom distance after meteor_barrage ends and cancels restoration on manual zoom', () => {
      const grid = createFlatGrid(14);
      const engine = new MatchEngine(createTestConfig(), grid);
      engine.phase = 'RESOLVING';
      const mutableDisasters = engine.activeDisasters as unknown as DisasterState[];
      mutableDisasters.push(
        makeDisaster({
          id: 'd_barrage_restore',
          kind: 'meteor_barrage',
          phase: 'barrage',
          target: { x: 64, y: 18, z: 64 },
          pos: { x: 64, y: 18, z: 64 },
          meteorsLeft: 4,
        }),
      );

      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybrid = new HybridCamera();
      hybrid.recenter({ x: 64, y: 18, z: 64 });
      hybrid.zoom(50 * Math.log(40 / 24)); // distance 24 -> 40
      hybrid.update(cam, null, grid, 0.016);
      const islandCenter = new THREE.Vector3(64, 18, 64);
      expect(cam.position.distanceTo(islandCenter)).toBeCloseTo(40, 1);

      // During meteor_barrage, camera pulls out toward ~87.4
      for (let i = 0; i < 120; i++) {
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      expect(cam.position.distanceTo(islandCenter)).toBeGreaterThan(80);

      // Barrage finishes -> camera smoothly restores back to pre-barrage distance (40)
      mutableDisasters.length = 0;
      engine.phase = 'ACTING';
      const active = engine.getActiveUnit()!;
      active.pos = { x: 64, y: 18, z: 64 };
      for (let i = 0; i < 180; i++) {
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      expect(cam.position.distanceTo(islandCenter)).toBeCloseTo(40, 0);

      // Repeat barrage, then cancel restoration mid-return with manual zoom()
      engine.phase = 'RESOLVING';
      mutableDisasters.push(
        makeDisaster({
          id: 'd_barrage_cancel',
          kind: 'meteor_barrage',
          phase: 'barrage',
          target: { x: 64, y: 18, z: 64 },
          pos: { x: 64, y: 18, z: 64 },
          meteorsLeft: 4,
        }),
      );
      for (let i = 0; i < 120; i++) {
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      expect(cam.position.distanceTo(islandCenter)).toBeGreaterThan(80);

      mutableDisasters.length = 0;
      engine.phase = 'ACTING';
      hybrid.update(cam, engine, grid, 1 / 60);
      // User manually zooms out/in -> must cancel restoration and hold user's chosen zoom
      hybrid.zoom(10);
      hybrid.update(cam, engine, grid, 1 / 60);
      const manualDist = cam.position.distanceTo(islandCenter);
      for (let i = 0; i < 120; i++) {
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      expect(cam.position.distanceTo(islandCenter)).toBeCloseTo(manualDist, 1);
    });

    it('tracks visible disaster focus point during RESOLVING and respects Fog gating on hidden enemy disasters', () => {
      const grid = createFlatGrid(14);
      const engine = new MatchEngine(createTestConfig(), grid);
      engine.phase = 'RESOLVING';
      (engine.activeDisasters as unknown as DisasterState[]).push(
        makeDisaster({
          id: 'd_bomb_vis',
          kind: 'bomb_500kg',
          phase: 'embedded',
          pos: { x: 96, y: 16, z: 96 },
          target: { x: 96, y: 16, z: 96 },
        }),
      );

      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybrid = new HybridCamera();
      hybrid.recenter({ x: 30, y: 16, z: 30 });
      hybrid.update(cam, null, grid, 0.016);
      const startPos = cam.position.clone();

      for (let i = 0; i < 60; i++) {
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      expect(cam.position.distanceTo(startPos)).toBeGreaterThan(25);

      // Fog of War: hidden enemy disaster must NOT pull the camera
      const fogConfig = createTestConfig();
      fogConfig.fogOfWar = true;
      fogConfig.fogVisionRadius = 15;
      fogConfig.teams[1].isCpu = true;
      const fogEngine = new MatchEngine(fogConfig, grid);
      fogEngine.units[0].pos = { x: 30, y: 16, z: 30 };
      fogEngine.units[1].pos = { x: 96, y: 16, z: 96 };
      fogEngine.fog.update(fogEngine.units, fogEngine.projectiles, fogEngine.waterLevel, 0);
      fogEngine.phase = 'RESOLVING';
      (fogEngine.activeDisasters as unknown as DisasterState[]).push(
        makeDisaster({
          id: 'd_enemy_hidden',
          kind: 'bomb_500kg',
          ownerId: 't1_u0',
          ownerTeamIndex: 1,
          phase: 'embedded',
          pos: { x: 96, y: 16, z: 96 },
          target: { x: 96, y: 16, z: 96 },
        }),
      );

      const fogCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const fogHybrid = new HybridCamera();
      fogHybrid.recenter({ x: 30, y: 16, z: 30 });
      fogHybrid.update(fogCam, fogEngine, grid, 0.016);
      const fogStart = fogCam.position.clone();
      for (let i = 0; i < 40; i++) {
        fogHybrid.update(fogCam, fogEngine, grid, 1 / 60);
      }
      expect(fogCam.position.distanceTo(fogStart)).toBeLessThan(1.0);
    });
  });

  describe('Forts turret overwatch & ownerTeamIndex projectile camera focus', () => {
    it('follows friendly Turret overwatch shell via ownerTeamIndex even in Fog, while hiding unspotted enemy turret shells', () => {
      const grid = createFlatGrid(14);
      const fogConfig = createTestConfig();
      fogConfig.fogOfWar = true;
      fogConfig.fogVisionRadius = 15;
      fogConfig.teams[1].isCpu = true;

      const engine = new MatchEngine(fogConfig, grid);
      engine.units[0].pos = { x: 30, y: 16, z: 30 };
      engine.units[1].pos = { x: 96, y: 16, z: 96 };
      engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
      engine.phase = 'RESOLVING';

      // Friendly turret shell far inside fog, with non-unit ownerId but ownerTeamIndex = 0
      engine.projectiles.push({
        id: 'proj_turret_friendly',
        weaponId: 'mortar',
        ownerId: 'fort_turret_0',
        ownerTeamIndex: 0,
        isTurretShell: true,
        pos: { x: 92, y: 24, z: 92 },
        vel: { x: 8, y: 4, z: 8 },
        fuse: 4,
        age: 0.1,
        bounces: false,
        windFactor: 0,
        blastRadius: 2.6,
        maxDamage: 20,
      });

      const cam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybrid = new HybridCamera();
      hybrid.recenter({ x: 30, y: 16, z: 30 });
      hybrid.update(cam, null, grid, 0.016);
      const startPos = cam.position.clone();

      for (let i = 0; i < 60; i++) {
        hybrid.update(cam, engine, grid, 1 / 60);
      }
      expect(cam.position.distanceTo(startPos)).toBeGreaterThan(25);

      // Enemy turret shell (ownerTeamIndex = 1) outside viewerTeam 0 Fog vision must NOT pull camera
      engine.projectiles.length = 0;
      engine.projectiles.push({
        id: 'proj_turret_enemy',
        weaponId: 'mortar',
        ownerId: 'fort_turret_1',
        ownerTeamIndex: 1,
        isTurretShell: true,
        pos: { x: 96, y: 24, z: 96 },
        vel: { x: -8, y: 4, z: -8 },
        fuse: 4,
        age: 0.1,
        bounces: false,
        windFactor: 0,
        blastRadius: 2.6,
        maxDamage: 20,
      });

      const enemyCam = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const enemyHybrid = new HybridCamera();
      enemyHybrid.recenter({ x: 30, y: 16, z: 30 });
      enemyHybrid.update(enemyCam, null, grid, 0.016);
      const enemyStart = enemyCam.position.clone();

      for (let i = 0; i < 45; i++) {
        enemyHybrid.update(enemyCam, engine, grid, 1 / 60);
      }
      expect(enemyCam.position.distanceTo(enemyStart)).toBeLessThan(1.0);
    });

    it('tracks getFortFocusPoint() during RESOLVING when visible and respects Fog gating on unspotted enemy turrets', () => {
      const grid = createFlatGrid(14);
      const fogConfig = createTestConfig();
      fogConfig.fogOfWar = true;
      fogConfig.fogVisionRadius = 15;
      fogConfig.teams[1].isCpu = true;

      const engine = new MatchEngine(fogConfig, grid);
      engine.units[0].pos = { x: 30, y: 16, z: 30 };
      engine.units[1].pos = { x: 96, y: 16, z: 96 };
      engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
      engine.phase = 'RESOLVING';

      const makeView = (
        focusPoint: { x: number; y: number; z: number } | null,
        viewerTeam: number | null,
        forts: MatchView['forts'] = null,
      ): MatchView => ({
        config: engine.config,
        grid: engine.grid,
        fog: engine.fog,
        phase: engine.phase,
        roundNumber: engine.roundNumber,
        turnCount: engine.turnCount,
        waterLevel: engine.waterLevel,
        suddenDeathActive: engine.suddenDeathActive,
        wind: engine.wind,
        teams: engine.teams,
        units: engine.units,
        projectiles: engine.projectiles,
        mines: engine.mines,
        crates: engine.crates,
        fireEmbers: engine.fireEmbers,
        gasClouds: engine.gasClouds,
        activeCritters: engine.activeCritters,
        activeDisasters: engine.activeDisasters,
        forts,
        activeTeamIndex: engine.activeTeamIndex,
        activeUnitId: engine.activeUnitId,
        turnTimer: engine.turnTimer,
        retreatTimer: engine.retreatTimer,
        selectedWeapon: engine.selectedWeapon,
        fuseSeconds: engine.fuseSeconds,
        isCharging: engine.isCharging,
        chargeRatio: engine.chargeRatio,
        shotgunShotsLeft: engine.shotgunShotsLeft,
        ropeLatchesLeft: engine.ropeLatchesLeft,
        activeTool: engine.activeTool,
        jetpackUsedThisTurn: engine.jetpackUsedThisTurn,
        pogoUsedThisTurn: engine.pogoUsedThisTurn,
        bridgeUsedThisTurn: engine.bridgeUsedThisTurn,
        parachuteUsedThisTurn: engine.parachuteUsedThisTurn,
        parachuteArmed: engine.parachuteArmed,
        lowGravityActive: engine.lowGravityActive,
        lowGravityUsedThisTurn: engine.lowGravityUsedThisTurn,
        damageMultiplier: engine.damageMultiplier,
        doubleDamageUsedThisTurn: engine.doubleDamageUsedThisTurn,
        radarScan: engine.radarScan,
        homingTarget: engine.homingTarget,
        winnerTeamIndex: engine.winnerTeamIndex,
        isDraw: engine.isDraw,
        stats: engine.stats,
        getActiveUnit: () => engine.getActiveUnit(),
        getTeamTotalHp: (idx) => engine.getTeamTotalHp(idx),
        getViewerTeamIndex: () => viewerTeam,
        getHazardFocusPoint: () => null,
        getControlledCritter: () => null,
        getCritterFocusPoint: () => null,
        getDisasterFocusPoint: () => null,
        getFortFocusPoint: () => focusPoint,
        validateTeleportTarget: (hp, hn, vt) => engine.validateTeleportTarget(hp, hn, vt),
        getLocalTeamIndex: () => viewerTeam,
        isLocalPlayerControllingTurn: () => false,
      });

      // 1. Visible (viewerTeam === null) fort focus pulls camera smoothly to (92, 22, 92)
      const camVis = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybridVis = new HybridCamera();
      hybridVis.recenter({ x: 30, y: 16, z: 30 });
      hybridVis.update(camVis, null, grid, 0.016);
      const startVis = camVis.position.clone();
      const visView = makeView({ x: 92, y: 22, z: 92 }, null);

      for (let i = 0; i < 60; i++) {
        hybridVis.update(camVis, visView, grid, 1 / 60);
      }
      expect(camVis.position.distanceTo(startVis)).toBeGreaterThan(25);

      // 2. Unspotted enemy turret focus outside viewerTeam 0 Fog vision must NOT pull camera
      const camFog = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybridFog = new HybridCamera();
      hybridFog.recenter({ x: 30, y: 16, z: 30 });
      hybridFog.update(camFog, null, grid, 0.016);
      const startFog = camFog.position.clone();
      const hiddenView = makeView({ x: 96, y: 22, z: 96 }, 0);

      for (let i = 0; i < 45; i++) {
        hybridFog.update(camFog, hiddenView, grid, 1 / 60);
      }
      expect(camFog.position.distanceTo(startFog)).toBeLessThan(1.0);

      // 3. Active friendly turret focus IS tracked by viewerTeam 0 even if fog hasn't marked its muzzle
      const camFriendly = new THREE.PerspectiveCamera(44, 16 / 9, 0.5, 500);
      const hybridFriendly = new HybridCamera();
      hybridFriendly.recenter({ x: 30, y: 16, z: 30 });
      hybridFriendly.update(camFriendly, null, grid, 0.016);
      const startFriendly = camFriendly.position.clone();
      const friendlyTurretView = makeView({ x: 88, y: 22, z: 88 }, 0, {
        slots: [],
        buildings: [
          {
            id: 'b_t0_turret',
            slotId: 's_t0_turret',
            kind: 'turret',
            teamIndex: 0,
            level: 1,
            hp: 150,
            maxHp: 150,
            pos: { x: 88, y: 15, z: 88 },
            bounds: { minX: 86, minY: 15, minZ: 86, maxX: 90, maxY: 19, maxZ: 90 },
            foundationRatio: 1,
            structureRatio: 1,
            isolated: false,
            alive: true,
          },
        ],
        fortActionUsedThisTurn: false,
        repairCooldownByTeam: [0, 0],
        wonderTurnsLeftByTeam: [null, null],
        unlockedTiersByTeam: [[], []],
      });

      for (let i = 0; i < 60; i++) {
        hybridFriendly.update(camFriendly, friendlyTurretView, grid, 1 / 60);
      }
      expect(camFriendly.position.distanceTo(startFriendly)).toBeGreaterThan(25);
    });
  });

  describe('Side View camera', () => {
    const SMALL = STRIP_SIZE_PRESETS.small;

    function sideRig(aspect = 16 / 9, preset = SMALL) {
      // far plane well out: in game DioramaScene.setFogRange pushes it past the fog
      const cam = new THREE.PerspectiveCamera(44, aspect, 0.15, 5000);
      const hybrid = new HybridCamera();
      hybrid.setSideBoard(preset.sizeX, preset.sizeY, preset.sizeZ / 2);
      const grid = new VoxelGrid(preset.sizeX, preset.sizeY, preset.sizeZ, { strip: true });
      return { cam, hybrid, grid };
    }

    function inFrustum(cam: THREE.PerspectiveCamera, p: { x: number; y: number; z: number }): boolean {
      cam.updateMatrixWorld();
      const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      return new THREE.Frustum().setFromProjectionMatrix(m).containsPoint(new THREE.Vector3(p.x, p.y, p.z));
    }

    function sideEngine(): MatchEngine {
      return new MatchEngine({ ...createTestConfig(), gameMode: 'side', mapSize: 'small' });
    }

    function run(hybrid: HybridCamera, cam: THREE.PerspectiveCamera, engine: MatchEngine | null, grid: VoxelGrid, frames: number) {
      for (let i = 0; i < frames; i++) hybrid.update(cam, engine, grid, 1 / 60);
    }

    it('frameBoard shows the whole strip, both ends, whatever the screen shape', () => {
      for (const aspect of [16 / 9, 4 / 3]) {
        const { cam, hybrid, grid } = sideRig(aspect);
        hybrid.frameBoard({ x: grid.sizeX / 2, y: 20, z: grid.planeZ }, aspect);
        run(hybrid, cam, null, grid, 60);
        expect(inFrustum(cam, { x: 1, y: 20, z: grid.sizeZ })).toBe(true);
        expect(inFrustum(cam, { x: grid.sizeX - 1, y: 20, z: grid.sizeZ })).toBe(true);
      }
    });

    it('stays zoomed all the way out when the window changes shape', () => {
      const { cam, hybrid, grid } = sideRig(16 / 9);
      hybrid.zoom(10000);
      run(hybrid, cam, null, grid, 1);
      cam.aspect = 1; // narrower: the whole strip now needs more distance
      cam.updateProjectionMatrix();
      run(hybrid, cam, null, grid, 1);
      expect(inFrustum(cam, { x: 1, y: 20, z: grid.sizeZ })).toBe(true);
      expect(inFrustum(cam, { x: grid.sizeX - 1, y: 20, z: grid.sizeZ })).toBe(true);
    });

    it('a closer zoom is left alone when the window changes shape', () => {
      const { cam, hybrid, grid } = sideRig(16 / 9);
      hybrid.zoom(10000);
      hybrid.zoom(-40);
      run(hybrid, cam, null, grid, 1);
      const before = hybrid.getOrbitView().distance;
      cam.aspect = 1;
      run(hybrid, cam, null, grid, 1);
      expect(hybrid.getOrbitView().distance).toBeCloseTo(before, 5);
    });

    it('a free target dropped before Side View does not loosen the follow', () => {
      const hybrid = new HybridCamera();
      hybrid.setFreeTarget(true);
      hybrid.setFreeTarget(false);
      hybrid.setSideBoard(SMALL.sizeX, SMALL.sizeY, SMALL.sizeZ / 2);
      expect((hybrid as any).sideReturning).toBe(false);
    });

    it('free target: panByInput moves up and along x inside the strip; following resumes smoothly', () => {
      const { cam, hybrid, grid } = sideRig();
      const engine = sideEngine();
      const active = engine.getActiveUnit()!;
      active.pos = { x: 80, y: 30, z: 4 };
      engine.phase = 'ACTING';
      hybrid.recenter(active.pos);
      run(hybrid, cam, engine, grid, 60);
      hybrid.setFreeTarget(true);
      const y0 = hybrid.getTarget().y;
      const x0 = hybrid.getTarget().x;
      hybrid.panByInput(1, 0, 0.5);
      hybrid.panByInput(0, 1, 0.5);
      expect(hybrid.getTarget().y).toBeGreaterThan(y0);
      expect(hybrid.getTarget().x).toBeGreaterThan(x0);
      for (let i = 0; i < 600; i++) hybrid.panByInput(0, 1, 0.5);
      run(hybrid, cam, engine, grid, 1);
      expect(hybrid.getTarget().x).toBeLessThanOrEqual(SMALL.sizeX + 1e-9);
      for (let i = 0; i < 600; i++) hybrid.panByInput(1, 0, 0.5);
      run(hybrid, cam, engine, grid, 1);
      expect(hybrid.getTarget().y).toBeLessThanOrEqual(SMALL.sizeY + 40);
      const farX = hybrid.getTarget().x;
      run(hybrid, cam, engine, grid, 30); // still free: no re-follow
      expect(Math.abs(hybrid.getTarget().x - farX)).toBeLessThan(1e-6);
      hybrid.setFreeTarget(false);
      run(hybrid, cam, engine, grid, 1);
      expect(Math.abs(hybrid.getTarget().x - farX)).toBeLessThan(0.15 * Math.abs(farX - 80)); // one blend step, no snap
      run(hybrid, cam, engine, grid, 240);
      expect(Math.abs(hybrid.getTarget().x - 80)).toBeLessThan(1);
    });

    it('zooms out on a high shot so the ground under it stays in view, then comes back', () => {
      const engine = sideEngine();
      const { cam, hybrid, grid } = sideRig();
      for (let x = 0; x < grid.sizeX; x++) {
        for (let z = 0; z < grid.sizeZ; z++) {
          for (let y = 0; y <= 10; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
      const planeZ = SMALL.sizeZ / 2;
      const active = engine.getActiveUnit()!;
      active.pos = { x: 90, y: 11, z: planeZ };
      engine.phase = 'ACTING';
      hybrid.recenter(active.pos);
      run(hybrid, cam, engine, grid, 120);
      const rest = cam.position.z;

      const shot = {
        id: 'p1', weaponId: 'bazooka' as const, ownerId: active.id, pos: { x: 90, y: 58, z: planeZ },
        vel: { x: 0, y: 0, z: 0 }, fuse: 8, age: 0.1, bounces: false, windFactor: 1, blastRadius: 3, maxDamage: 40,
      };
      engine.phase = 'RESOLVING';
      engine.projectiles.push(shot);
      run(hybrid, cam, engine, grid, 180);
      expect(inFrustum(cam, shot.pos)).toBe(true);
      // clear of the weapon bar along the bottom edge (screen y runs -1 to 1)
      expect(onScreen(cam, { x: 90, y: 11, z: planeZ }).y).toBeGreaterThan(-0.7);

      engine.projectiles.length = 0;
      engine.phase = 'ACTING';
      run(hybrid, cam, engine, grid, 240);
      expect(cam.position.z).toBeCloseTo(rest, 0);
    });

    describe('room for the rope', () => {
      const ball = { x: 96, y: 20, z: 4 };
      const above = { x: 96, y: 48, z: 4 };

      function ropeRig() {
        const engine = sideEngine();
        engine.phase = 'ACTING';
        engine.getActiveUnit()!.pos = { ...ball };
        const { cam, hybrid } = sideRig();
        hybrid.recenter(ball);
        run(hybrid, cam, engine, engine.grid, 180);
        const step = (frames: number) => run(hybrid, cam, engine, engine.grid, frames);
        return { engine, cam, hybrid, step };
      }

      /** Clear of the timer above, the weapon bar below and the screen's sides. */
      function expectFree(cam: THREE.PerspectiveCamera, p: { x: number; y: number; z: number }) {
        const s = onScreen(cam, p);
        expect(s.y).toBeLessThanOrEqual(0.65);
        expect(s.y).toBeGreaterThanOrEqual(-0.6);
        expect(Math.abs(s.x)).toBeLessThanOrEqual(0.85);
      }

      it('an anchor 28 blocks above the ball comes into view with it', () => {
        const { cam, hybrid, step } = ropeRig();
        expect(onScreen(cam, above).y).toBeGreaterThan(1);
        const z = cam.position.z;
        hybrid.setRopePoint(above);
        step(1);
        expect(cam.position.z - z).toBeLessThan(3); // eased, not a jump
        step(89);
        expectFree(cam, above);
        expectFree(cam, ball);
      });

      it('a point far to the side comes into view beside the team panel', () => {
        const { cam, hybrid, step } = ropeRig();
        const side = { x: 66, y: 22, z: 4 };
        hybrid.setSideInset(0.2);
        hybrid.zoom(-20);
        step(180);
        hybrid.setRopePoint(side);
        step(90);
        for (const p of [side, ball]) {
          expectFree(cam, p);
          expect(onScreen(cam, p).x).toBeGreaterThan(-0.6); // the panel covers the left fifth
        }
      });

      it('a point already in view moves nothing', () => {
        const { cam, hybrid, step } = ropeRig();
        const before = cam.position.clone();
        hybrid.setRopePoint({ x: 100, y: 26, z: 4 });
        step(90);
        expect(cam.position).toEqual(before);
      });

      it("with the point gone, the player's own zoom and height are back within 1.5 s, also when they zoomed meanwhile", () => {
        const plain = ropeRig();
        const roped = ropeRig();
        roped.hybrid.setRopePoint(above);
        roped.step(90);
        for (const rig of [plain, roped]) {
          rig.hybrid.zoom(-5);
          rig.step(90);
        }
        expect(roped.cam.position.z).toBeGreaterThan(plain.cam.position.z + 5);
        roped.hybrid.setRopePoint(null);
        plain.step(90);
        roped.step(90);
        expect(roped.cam.position.distanceTo(plain.cam.position)).toBeLessThan(0.1);
      });

      it('it never zooms out past the normal limit', () => {
        const limit = ropeRig();
        limit.hybrid.zoom(1e6);
        limit.step(1);
        const maxZ = limit.cam.position.z;
        const { cam, hybrid, step } = ropeRig();
        hybrid.setRopePoint({ x: 96, y: 2000, z: 4 });
        step(180);
        expect(cam.position.z).toBeCloseTo(maxZ, 3);
        expect(cam.position.z).toBeLessThanOrEqual(maxZ + 1e-9);
        expect(Math.abs(onScreen(cam, ball).y)).toBeLessThan(1); // the ball wins
        hybrid.zoom(1e6); // their own zoom and the rope's don't add past it
        step(1);
        expect(cam.position.z).toBeCloseTo(maxZ, 6);
      });

      it("after the player pans away, the rope doesn't pull the view back", () => {
        const plain = ropeRig();
        const roped = ropeRig();
        roped.hybrid.setRopePoint(above);
        roped.step(90);
        for (const rig of [plain, roped]) rig.hybrid.panWorld(30, 0);
        plain.step(90);
        roped.step(90);
        expect(roped.cam.position.distanceTo(plain.cam.position)).toBeLessThan(0.1);
      });

      it('lets go during the action and while a controlled critter has the camera', () => {
        const action = ropeRig();
        const z = action.cam.position.z;
        action.hybrid.setRopePoint(above);
        action.step(90);
        action.engine.phase = 'RESOLVING';
        action.step(90);
        expect(action.cam.position.z).toBeCloseTo(z, 1);

        const critter = ropeRig();
        critter.hybrid.setRopePoint(above);
        critter.step(90);
        vi.spyOn(critter.engine, 'getControlledCritter').mockReturnValue({
          ownerTeamIndex: critter.engine.getViewerTeamIndex() ?? 0,
          pos: { ...ball },
        } as ReturnType<MatchEngine['getControlledCritter']>);
        critter.step(90);
        expect(critter.cam.position.z).toBeCloseTo(z, 1);
      });

      it('a new board forgets the point and the widening', () => {
        const { engine, cam, hybrid, step } = ropeRig();
        const z = cam.position.z;
        hybrid.setRopePoint(above);
        step(90);
        hybrid.setSideBoard(SMALL.sizeX, SMALL.sizeY, SMALL.sizeZ / 2);
        hybrid.recenter(engine.getActiveUnit()!.pos);
        step(1);
        expect(cam.position.z).toBeCloseTo(z, 6);
      });
    });

    it('leaves room for the team panel: the whole strip fits to its right', () => {
      const { cam, hybrid, grid } = sideRig();
      hybrid.recenter({ x: 96, y: 30, z: 4 });
      hybrid.setSideInset(0.2);
      run(hybrid, cam, null, grid, 1); // the zoom limit follows on the next frame
      hybrid.zoom(1e6);
      run(hybrid, cam, null, grid, 30);
      // screen x runs -1 to 1, so a fifth of the width ends at -0.6
      expect(onScreen(cam, { x: 0, y: 30, z: SMALL.sizeZ }).x).toBeGreaterThan(-0.6);
      expect(onScreen(cam, { x: SMALL.sizeX, y: 30, z: SMALL.sizeZ }).x).toBeLessThanOrEqual(1);
    });

    it('looks along -z with up +y from the +z side, so screen-right is +x, with a narrow field of view', () => {
      const { cam, hybrid, grid } = sideRig();
      hybrid.recenter({ x: 96, y: 30, z: 4 });
      hybrid.update(cam, null, grid, 1 / 60);

      expect(hybrid.mode).toBe('side');
      expect(hybrid.getCameraYaw()).toBe(Math.PI);
      const dir = cam.getWorldDirection(new THREE.Vector3());
      expect(Math.abs(dir.x)).toBeLessThan(1e-9);
      expect(Math.abs(dir.y)).toBeLessThan(1e-9);
      expect(Math.abs(dir.z + 1)).toBeLessThan(1e-9);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      expect(Math.abs(up.y - 1)).toBeLessThan(1e-9);
      expect(cam.position.z).toBeGreaterThan(SMALL.sizeZ);
      expect(cam.fov).toBeLessThanOrEqual(30);
      expect(onScreen(cam, { x: 100, y: 30, z: 4 }).x).toBeGreaterThan(onScreen(cam, { x: 96, y: 30, z: 4 }).x);
    });

    it('offers only the side camera until a new board is set', () => {
      const { hybrid } = sideRig();
      hybrid.setMode('tabletop');
      expect(hybrid.mode).toBe('side');
      expect(hybrid.toggleMode()).toBe('side');
      expect(hybrid.toggleFps()).toBe('side');
      expect(hybrid.exitFps()).toBe('side');

      hybrid.setBoardSize(128, 64, 128);
      expect(hybrid.mode).toBe('tabletop');
      expect(hybrid.toggleMode()).toBe('behind');
    });

    it('follows the active ball along x, and then its projectile', () => {
      const engine = sideEngine();
      const grid = engine.grid;
      const { cam, hybrid } = sideRig();
      const active = engine.getActiveUnit()!;
      active.pos = { x: 60, y: 30, z: 4 };
      hybrid.recenter(active.pos);
      run(hybrid, cam, engine, grid, 120);
      expect(Math.abs(cam.position.x - 60)).toBeLessThan(0.5);

      active.pos = { x: 140, y: 30, z: 4 };
      run(hybrid, cam, engine, grid, 120);
      expect(Math.abs(cam.position.x - 140)).toBeLessThan(0.5);

      engine.phase = 'RESOLVING';
      engine.projectiles.push({
        id: 'p1',
        weaponId: 'bazooka',
        ownerId: active.id,
        pos: { x: 90, y: 34, z: 4 },
        vel: { x: -20, y: 0, z: 0 },
        fuse: 8,
        age: 0.1,
        bounces: false,
        windFactor: 1,
        blastRadius: 3,
        maxDamage: 40,
      });
      run(hybrid, cam, engine, grid, 120);
      expect(Math.abs(cam.position.x - 90)).toBeLessThan(0.5);
      const dir = cam.getWorldDirection(new THREE.Vector3());
      expect(Math.abs(dir.z + 1)).toBeLessThan(1e-9);
    });

    it('holds its height through a hop but follows a real climb, at the default zoom and fully zoomed in', () => {
      for (const zoomIn of [false, true]) {
        const engine = sideEngine();
        const grid = engine.grid;
        const { cam, hybrid } = sideRig();
        const active = engine.getActiveUnit()!;
        active.pos = { x: 80, y: 30, z: 4 };
        hybrid.recenter(active.pos);
        run(hybrid, cam, engine, grid, 1);
        if (zoomIn) hybrid.zoom(-1e6);
        run(hybrid, cam, engine, grid, 60);
        const restY = cam.position.y;

        active.pos = { x: 80, y: 32.9, z: 4 }; // a jump peaks ~2.9 blocks up
        run(hybrid, cam, engine, grid, 20);
        expect(Math.abs(cam.position.y - restY)).toBeLessThan(1e-6);

        active.pos = { x: 80, y: 52, z: 4 };
        run(hybrid, cam, engine, grid, 120);
        expect(cam.position.y).toBeGreaterThan(restY + 10);
      }
    });

    describe('fully zoomed in, keeps the followed point within |NDC| 0.8 on every frame', () => {
      const DT = 1 / 60;

      /** Moves the followed point each frame, updates the camera, and returns the point's peak |NDC| on either axis. */
      function peakNdc(
        hybrid: HybridCamera,
        cam: THREE.PerspectiveCamera,
        engine: MatchEngine,
        frames: number,
        move: () => { x: number; y: number; z: number },
      ): number {
        let peak = 0;
        for (let i = 0; i < frames; i++) {
          const p = move();
          hybrid.update(cam, engine, engine.grid, DT);
          const s = onScreen(cam, p);
          peak = Math.max(peak, Math.abs(s.x), Math.abs(s.y));
        }
        return peak;
      }

      function zoomedInRig(engine: MatchEngine, at: { x: number; y: number; z: number }) {
        const { cam, hybrid } = sideRig();
        hybrid.recenter(at);
        hybrid.update(cam, engine, engine.grid, DT);
        hybrid.zoom(-1e6);
        run(hybrid, cam, engine, engine.grid, 30);
        return { cam, hybrid };
      }

      it('a 24-block fall while acting', () => {
        const engine = sideEngine();
        engine.phase = 'ACTING';
        const active = engine.getActiveUnit()!;
        active.pos = { x: 96, y: 44, z: 4 };
        const { cam, hybrid } = zoomedInRig(engine, active.pos);
        let vy = 0;
        const peak = peakNdc(hybrid, cam, engine, 120, () => {
          vy -= 32 * DT;
          active.pos = { x: 96, y: Math.max(20, active.pos.y + vy * DT), z: 4 };
          return active.pos;
        });
        expect(active.pos.y).toBe(20);
        expect(peak).toBeLessThanOrEqual(0.8);
      });

      it('a 24 b/s knock while resolving', () => {
        const engine = sideEngine();
        engine.phase = 'RESOLVING';
        for (const u of engine.units) {
          u.settled = true;
          u.vel = { x: 0, y: 0, z: 0 };
        }
        const knocked = engine.units[0];
        knocked.pos = { x: 60, y: 40, z: 4 };
        const { cam, hybrid } = zoomedInRig(engine, knocked.pos);
        knocked.settled = false;
        knocked.vel = { x: 17, y: 17, z: 0 }; // 24 b/s at 45°
        const peak = peakNdc(hybrid, cam, engine, 120, () => {
          knocked.vel.y -= 32 * DT;
          knocked.pos = {
            x: knocked.pos.x + knocked.vel.x * DT,
            y: knocked.pos.y + knocked.vel.y * DT,
            z: 4,
          };
          return knocked.pos;
        });
        expect(knocked.pos.y).toBeLessThan(15); // fell well past its start
        expect(peak).toBeLessThanOrEqual(0.8);
      });

      it('a 95 b/s horizontal projectile', () => {
        const engine = sideEngine();
        const active = engine.getActiveUnit()!;
        active.pos = { x: 20, y: 30, z: 4 };
        const { cam, hybrid } = zoomedInRig(engine, active.pos);
        engine.phase = 'RESOLVING';
        const shot = {
          id: 'rocket',
          weaponId: 'bazooka' as const,
          ownerId: active.id,
          pos: { x: 20, y: 30, z: 4 },
          vel: { x: 95, y: 0, z: 0 },
          fuse: 8,
          age: 0,
          bounces: false,
          windFactor: 0,
          blastRadius: 3,
          maxDamage: 40,
        };
        engine.projectiles.push(shot);
        const peak = peakNdc(hybrid, cam, engine, 90, () => {
          shot.pos = { x: shot.pos.x + 95 * DT, y: 30, z: 4 };
          return shot.pos;
        });
        expect(shot.pos.x).toBeGreaterThan(160);
        expect(peak).toBeLessThanOrEqual(0.8);
      });
    });

    it('fully zoomed out, shows both strip ends (sea included) on every strip size and screen shape', () => {
      for (const preset of [STRIP_SIZE_PRESETS.small, STRIP_SIZE_PRESETS.medium, STRIP_SIZE_PRESETS.large]) {
        for (const aspect of [16 / 9, 4 / 3, 1]) {
          const { cam, hybrid, grid } = sideRig(aspect, preset);
          hybrid.recenter({ x: 20, y: 30, z: 4 });
          run(hybrid, cam, null, grid, 1); // as in game, a frame tells the zoom limits the screen shape
          hybrid.zoom(1e6);
          run(hybrid, cam, null, grid, 2);
          for (const x of [0, preset.sizeX]) {
            for (const z of [0, preset.sizeZ]) {
              for (const y of [0, preset.sizeY]) {
                expect(inFrustum(cam, { x, y, z }), `${preset.id} ${aspect.toFixed(2)} (${x},${y},${z})`).toBe(true);
              }
            }
          }
          // ...and the strip fills the width rather than sitting small in the middle
          expect(onScreen(cam, { x: 0, y: 30, z: preset.sizeZ }).x).toBeLessThan(-0.9);
        }
      }
    });

    it('limits zoom-in so 20-30 blocks of width stay in view', () => {
      for (const aspect of [16 / 9, 4 / 3]) {
        const { cam, hybrid, grid } = sideRig(aspect);
        hybrid.recenter({ x: 96, y: 30, z: 4 });
        run(hybrid, cam, null, grid, 1);
        hybrid.zoom(-1e6);
        run(hybrid, cam, null, grid, 2);
        const t = hybrid.getTarget();
        const perBlock = onScreen(cam, { x: t.x + 1, y: t.y, z: 4 }).x - onScreen(cam, { x: t.x, y: t.y, z: 4 }).x;
        const widthBlocks = 2 / perBlock;
        expect(widthBlocks).toBeGreaterThanOrEqual(20);
        expect(widthBlocks).toBeLessThanOrEqual(30);
      }
    });

    it('pans in x and y but never past the strip', () => {
      const { cam, hybrid, grid } = sideRig();
      hybrid.recenter({ x: 96, y: 30, z: 4 });
      run(hybrid, cam, null, grid, 1);

      hybrid.pan(-200, 0); // drag left: the view moves right
      run(hybrid, cam, null, grid, 1);
      expect(cam.position.x).toBeGreaterThan(96);

      hybrid.pan(1e6, 0);
      run(hybrid, cam, null, grid, 1);
      expect(cam.position.x).toBeGreaterThan(0);
      expect(onScreen(cam, { x: -3, y: cam.position.y, z: SMALL.sizeZ }).x).toBeLessThan(-1);

      hybrid.pan(-1e6, 0);
      run(hybrid, cam, null, grid, 1);
      expect(cam.position.x).toBeLessThan(SMALL.sizeX);
      expect(onScreen(cam, { x: SMALL.sizeX + 3, y: cam.position.y, z: SMALL.sizeZ }).x).toBeGreaterThan(1);

      hybrid.pan(0, 1e6); // drag down: the view moves up
      run(hybrid, cam, null, grid, 1);
      expect(onScreen(cam, { x: cam.position.x, y: SMALL.sizeY + 17, z: SMALL.sizeZ }).y).toBeGreaterThan(1);

      hybrid.pan(0, -1e6);
      run(hybrid, cam, null, grid, 1);
      expect(onScreen(cam, { x: cam.position.x, y: -3, z: SMALL.sizeZ }).y).toBeLessThan(-1);
    });

    it('never orbits', () => {
      const { cam, hybrid, grid } = sideRig();
      hybrid.recenter({ x: 96, y: 30, z: 4 });
      hybrid.orbit(400, 300);
      run(hybrid, cam, null, grid, 1);
      const dir = cam.getWorldDirection(new THREE.Vector3());
      expect(Math.abs(dir.z + 1)).toBeLessThan(1e-9);
      expect(hybrid.getCameraYaw()).toBe(Math.PI);
    });

    it('zooms out to the whole strip during a meteor barrage', () => {
      const engine = sideEngine();
      const grid = engine.grid;
      const { cam, hybrid } = sideRig();
      hybrid.recenter({ x: 96, y: 30, z: 4 });
      hybrid.zoom(-1e6);
      engine.phase = 'RESOLVING';
      (engine.activeDisasters as unknown as DisasterState[]).push({
        id: 'd_barrage',
        kind: 'meteor_barrage',
        ownerId: 't0_u0',
        ownerTeamIndex: 0,
        phase: 'barrage',
        timer: 0,
        age: 0.1,
        target: { x: 96, y: 30, z: 4 },
        pos: { x: 96, y: 30, z: 4 },
        vel: { x: 0, y: 0, z: 0 },
        slamsLeft: 0,
        tickTimer: 0,
        meteorsLeft: 8,
        meteorTargets: [],
        remainingCap: {},
        burnCooldowns: {},
        carveFloorY: 0,
      });
      run(hybrid, cam, engine, grid, 240);
      expect(inFrustum(cam, { x: 0, y: 10, z: SMALL.sizeZ })).toBe(true);
      expect(inFrustum(cam, { x: SMALL.sizeX, y: 10, z: SMALL.sizeZ })).toBe(true);
    });
  });

  it('frameBoard shows the whole board, keeps the angle, and survives a saved-view round trip', () => {
    const cam = new HybridCamera();
    const grid = new VoxelGrid(192, 72, 192);
    for (const aspect of [1.5, 0.7]) {
      const three = new THREE.PerspectiveCamera(44, aspect, 0.15, 3000);
      cam.setBoardSize(192, 72, 192);
      const before = cam.getOrbitView();
      cam.frameBoard({ x: 96, y: 14, z: 96 }, aspect, 44);
      cam.update(three, null, grid, 0.016);
      three.updateMatrixWorld();
      const fill = [[0, 0], [192, 0], [0, 192], [192, 192]].map(([x, z]) => {
        const p = new THREE.Vector3(x, 14, z).project(three);
        return Math.max(Math.abs(p.x) / 0.8, Math.abs(p.y) / 0.9);
      });
      expect(Math.max(...fill)).toBeLessThanOrEqual(1.01);
      expect(Math.max(...fill)).toBeGreaterThan(0.97); // not needlessly far
      const view = cam.getOrbitView();
      expect(view.yaw).toBe(before.yaw);
      expect(view.pitch).toBe(before.pitch);
      cam.setOrbitView(view);
      expect(cam.getOrbitView().distance).toBeCloseTo(view.distance, 5);
    }
  });

  it('editor cursor rays reach the far corners of a framed Large map, even in a narrow window', () => {
    const cam = new HybridCamera();
    const grid = new VoxelGrid(256, 80, 256);
    for (const aspect of [16 / 9, 0.5]) {
      const three = new THREE.PerspectiveCamera(44, aspect, 0.15, 5000);
      cam.setBoardSize(256, 80, 256);
      cam.frameBoard({ x: 128, y: 14, z: 128 }, aspect, 44);
      cam.update(three, null, grid, 0.016);
      for (const [x, z] of [[0, 0], [256, 0], [0, 256], [256, 256]]) {
        expect(three.position.distanceTo(new THREE.Vector3(x, 0, z))).toBeLessThan(EDITOR_RAY_MAX_DIST);
      }
    }
  });

  it('a saved zoomed-out view keeps its distance after a match seen from another angle', () => {
    const cam = new HybridCamera();
    const target = { x: 64, y: 14, z: 64 };
    cam.setBoardSize(128, 64, 128);
    cam.frameBoard(target, 16 / 9, 44);
    const view = cam.getOrbitView();
    cam.setBoardSize(128, 64, 128); // the match resets the zoom limit
    cam.setOrbitView({ ...view, yaw: 0, pitch: 1.2, distance: 50 });
    cam.frameBoard(target, 16 / 9, 55);
    cam.restoreOrbitView(view);
    expect(cam.getOrbitView().distance).toBeCloseTo(view.distance, 5);
  });
});
