import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import { EffectsRenderer, FIREWORK_DELAYS, gasCloudOpacityScale } from '../../src/render/EffectsRenderer';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  GRID_X,
  GRID_Z,
  VoxelMaterial,
  type DisasterState,
  type MatchConfig,
  type MatchView,
  type SimEvent,
  type Vec3,
} from '../../src/sim/game/Types';
import { FIRE_EMBER_LIFETIME, GAS_CLOUD_VERTICAL_SCALE } from '../../src/sim/game/HazardSystem';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function createMockCanvas() {
  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineJoin: 'round',
    font: 'bold 36px sans-serif',
    textAlign: 'center',
    textBaseline: 'middle',
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn(),
  } as unknown as CanvasRenderingContext2D;

  return {
    width: 0,
    height: 0,
    getContext: (kind: string) => (kind === '2d' ? ctx : null),
  };
}

function createTestConfig(): MatchConfig {
  return {
    seed: 'effects-test',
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

describe('EffectsRenderer', () => {
  const origDocument = globalThis.document;

  beforeAll(() => {
    (globalThis as unknown as { document: unknown }).document = {
      createElement: (tag: string) => {
        if (tag === 'canvas') return createMockCanvas();
        return {};
      },
    };
  });

  afterAll(() => {
    (globalThis as unknown as { document: unknown }).document = origDocument;
  });

  it('syncs projectiles, mines, and crates and removes meshes when entities leave the engine', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const effects = new EffectsRenderer();

    engine.projectiles.push(
      {
        id: 'p_baz',
        weaponId: 'bazooka',
        ownerId: 't0_u0',
        pos: { x: 64, y: 24, z: 64 },
        vel: { x: 10, y: 5, z: 0 },
        fuse: 5,
        age: 0.2,
        bounces: false,
        windFactor: 1,
        blastRadius: 4.5,
        maxDamage: 45,
      },
      {
        id: 'p_grn',
        weaponId: 'grenade',
        ownerId: 't0_u0',
        pos: { x: 66, y: 24, z: 64 },
        vel: { x: 5, y: 4, z: 2 },
        fuse: 3,
        age: 0.1,
        bounces: true,
        windFactor: 0,
        blastRadius: 4.5,
        maxDamage: 45,
      },
      {
        id: 'p_cls',
        weaponId: 'cluster',
        ownerId: 't0_u0',
        pos: { x: 68, y: 24, z: 64 },
        vel: { x: 4, y: 3, z: 0 },
        fuse: 3,
        age: 0.1,
        bounces: true,
        windFactor: 0,
        blastRadius: 2.5,
        maxDamage: 15,
        isClusterParent: true,
      },
      {
        id: 'p_bmb',
        weaponId: 'cluster',
        ownerId: 't0_u0',
        pos: { x: 69, y: 24, z: 64 },
        vel: { x: 2, y: -4, z: 1 },
        fuse: 4,
        age: 0.1,
        bounces: false,
        windFactor: 0,
        blastRadius: 2.6,
        maxDamage: 20,
        isBomblet: true,
      },
      {
        id: 'p_air',
        weaponId: 'airstrike',
        ownerId: 't0_u0',
        pos: { x: 70, y: 60, z: 64 },
        vel: { x: 0, y: -15, z: 0 },
        fuse: 8,
        age: 0.5,
        bounces: false,
        windFactor: 0.25,
        blastRadius: 3.5,
        maxDamage: 30,
      },
      {
        id: 'p_dyn',
        weaponId: 'dynamite',
        ownerId: 't0_u0',
        pos: { x: 62, y: 15.5, z: 64 },
        vel: { x: 0, y: 0, z: 0 },
        fuse: 4.5,
        age: 0.5,
        bounces: false,
        windFactor: 0,
        blastRadius: 6.5,
        maxDamage: 70,
      },
    );

    engine.mines.push(
      {
        id: 'm_1',
        ownerId: 't0_u0',
        pos: { x: 60, y: 15.5, z: 64 },
        vel: { x: 0, y: 0, z: 0 },
        armed: false,
        armTimer: 2,
        triggered: false,
        fuseTimer: 1.5,
        grounded: true,
      },
      {
        id: 'm_2',
        ownerId: 't0_u0',
        pos: { x: 58, y: 15.5, z: 64 },
        vel: { x: 0, y: 0, z: 0 },
        armed: true,
        armTimer: 0,
        triggered: true,
        fuseTimer: 0.5,
        grounded: true,
      },
    );

    engine.crates.push(
      {
        id: 'c_hp',
        kind: 'health',
        pos: { x: 64, y: 30, z: 60 },
        vel: { x: 0, y: -12, z: 0 },
        parachuting: true,
        grounded: false,
      },
      {
        id: 'c_wpn',
        kind: 'weapon',
        weaponId: 'cluster',
        pos: { x: 64, y: 15.85, z: 58 },
        vel: { x: 0, y: 0, z: 0 },
        parachuting: false,
        grounded: true,
      },
    );

    effects.syncEntities(engine, 1.0);
    const projGroup = effects.group.getObjectByName('projectiles') as THREE.Group;
    const mineGroup = effects.group.getObjectByName('mines') as THREE.Group;
    const crateGroup = effects.group.getObjectByName('crates') as THREE.Group;

    expect(projGroup.children.length).toBe(6);
    expect(mineGroup.children.length).toBe(2);
    expect(crateGroup.children.length).toBe(2);

    // Parachute visible on parachuting crate, hidden on grounded crate
    const hpCrate = crateGroup.getObjectByName('crate-c_hp')!;
    const wpnCrate = crateGroup.getObjectByName('crate-c_wpn')!;
    expect(hpCrate.getObjectByName('parachute')!.visible).toBe(true);
    expect(wpnCrate.getObjectByName('parachute')!.visible).toBe(false);

    // Remove entities and verify cleanup
    engine.projectiles.length = 0;
    engine.mines.length = 0;
    engine.crates.length = 0;
    effects.syncEntities(engine, 1.5);

    expect(projGroup.children.length).toBe(0);
    expect(mineGroup.children.length).toBe(0);
    expect(crateGroup.children.length).toBe(0);

    effects.dispose();
  });

  it('shows 3D aim arrow and 6 trajectory dots during ACTING except for airstrike', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const effects = new EffectsRenderer();

    // During TURN_INTRO aim indicator is hidden
    engine.phase = 'TURN_INTRO';
    effects.syncEntities(engine, 0.5);
    const aimGroup = effects.group.getObjectByName('aim-indicator') as THREE.Group;
    expect(aimGroup.visible).toBe(false);

    // During ACTING with bazooka, arrow + 6 dots are visible
    engine.phase = 'ACTING';
    engine.selectedWeapon = 'bazooka';
    effects.syncEntities(engine, 0.6);
    expect(aimGroup.visible).toBe(true);
    const dotsGroup = aimGroup.getObjectByName('aim-dots') as THREE.Group;
    expect(dotsGroup.children.length).toBe(6);
    expect(dotsGroup.visible).toBe(true);

    // When airstrike is selected, 3D aim arrow hides
    engine.selectedWeapon = 'airstrike';
    effects.syncEntities(engine, 0.7);
    expect(aimGroup.visible).toBe(false);

    effects.dispose();
  });

  it('3D guns show a laser up to what they would hit, cyan on an enemy, instead of dots', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const effects = new EffectsRenderer();
    engine.phase = 'ACTING';
    engine.selectedWeapon = 'shotgun';
    const active = engine.getActiveUnit()!;
    const enemy = engine.units.find((u) => u.teamIndex !== active.teamIndex)!;
    for (const u of engine.units) if (u !== active && u !== enemy) u.alive = false;
    active.pos = { x: 40, y: 30, z: 40 };
    enemy.pos = { x: 40, y: 30, z: 60 };
    active.aimYaw = 0;
    active.aimPitch = 0;

    effects.syncEntities(engine, 0.5);
    const sight = effects.group.getObjectByName('gun-sight') as THREE.Group;
    const [, dot] = sight.children as THREE.Mesh[];
    const color = (dot.material as THREE.MeshBasicMaterial).color;
    expect(sight.visible).toBe(true);
    expect(effects.group.getObjectByName('aim-dots')!.visible).toBe(false);
    expect(color.getHexString()).toBe('2ff3ff');
    expect(dot.position.z).toBeGreaterThan(58.5);
    expect(dot.position.z).toBeLessThan(60);

    active.aimPitch = -0.6; // the ground in front
    effects.syncEntities(engine, 0.6);
    expect(color.getHexString()).toBe('ff2e2e');
    expect(dot.position.y).toBeCloseTo(15, 1);

    engine.selectedWeapon = 'bazooka';
    effects.syncEntities(engine, 0.7);
    expect(sight.visible).toBe(false);

    effects.dispose();
  });

  it('projects airstrike preview markers onto cave roofs via raycastVoxels', () => {
    const grid = createFlatGrid(14);
    // Add a cave roof at y = 30 above center (64, 64)
    for (let x = 60; x <= 68; x++) {
      for (let z = 60; z <= 68; z++) {
        grid.set(x, 30, z, VoxelMaterial.ROCK);
      }
    }

    const effects = new EffectsRenderer();
    effects.setAirstrikePreview(true, { x: 64.5, y: 15, z: 64.5 }, 0, grid);

    const preview = effects.group.getObjectByName('airstrike-preview') as THREE.Group;
    expect(preview.visible).toBe(true);

    const markersGroup = preview.getObjectByName('airstrike-markers') as THREE.Group;
    expect(markersGroup.children.length).toBe(5);

    // Center marker (index 2, offset 0) hits the cave roof top at y=31, not floor at y=15!
    const centerMarker = markersGroup.children[2];
    expect(centerMarker.position.y).toBeGreaterThan(30);

    // Outer marker (index 0, offset -7.6 -> z = 56.9, outside roof) hits the floor at y=15!
    const outerMarker = markersGroup.children[0];
    expect(outerMarker.position.y).toBeLessThan(18);
    expect(outerMarker.position.y).toBeGreaterThan(14);

    effects.setAirstrikePreview(false, null, 0, grid);
    expect(preview.visible).toBe(false);

    effects.dispose();
  });

  it('caps explosion rubble particles at 18 per blast and disposes expired damage sprite textures', () => {
    const effects = new EffectsRenderer();

    // Large explosion with 120 rubble entries
    const hugeRubble: Vec3[] = [];
    for (let i = 0; i < 120; i++) {
      hugeRubble.push({ x: 64 + (i % 5), y: 15 + Math.floor(i / 25), z: 64 + ((i * 3) % 5) });
    }

    const events: SimEvent[] = [
      { type: 'EXPLOSION', pos: { x: 64, y: 16, z: 64 }, radius: 6.5, maxDamage: 70, rubble: hugeRubble },
      { type: 'UNIT_DAMAGED', unitId: 't0_u0', pos: { x: 64, y: 17, z: 64 }, damage: 42, killed: false, source: 'bazooka' },
      { type: 'SPLASH', pos: { x: 40, y: 6, z: 40 } },
      { type: 'SHOTGUN_TRACE', from: { x: 60, y: 16, z: 60 }, to: { x: 70, y: 16, z: 60 } },
      { type: 'BAT_SWING', pos: { x: 62, y: 16, z: 62 }, dir: { x: 1, y: 0, z: 0 } },
    ];

    effects.handleEvents(events);

    const vfxGroup = effects.group.getObjectByName('transient-vfx') as THREE.Group;
    const rubbleCount = vfxGroup.children.filter((c) => c.name === 'rubble').length;
    expect(rubbleCount).toBeGreaterThan(0);
    expect(rubbleCount).toBeLessThanOrEqual(18);

    // Find the floating damage sprite and spy on its CanvasTexture.dispose()
    const dmgSprite = vfxGroup.children.find((c) => c.name === 'damage-popup') as THREE.Sprite;
    expect(dmgSprite).toBeDefined();
    const mat = dmgSprite.material as THREE.SpriteMaterial;
    expect(mat.map).toBeInstanceOf(THREE.CanvasTexture);
    const texDisposeSpy = vi.spyOn(mat.map!, 'dispose');
    const matDisposeSpy = vi.spyOn(mat, 'dispose');

    // Step past 1.5s so all transient VFX expire
    for (let i = 0; i < 30; i++) {
      effects.update(0.06);
    }

    expect(texDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
    expect(vfxGroup.children.length).toBe(0);

    effects.dispose();
  });

  it('spawns death poof and ghost VFX and cleans them up', () => {
    const effects = new EffectsRenderer();
    const vfxGroup = effects.group.getObjectByName('transient-vfx') as THREE.Group;
    effects.spawnDeathPoofVfx({ x: 64, y: 17, z: 64 }, ['#ffffff', '#dc143c']);
    effects.spawnGhostVfx({ x: 64, y: 17, z: 64 });
    expect(vfxGroup.children.filter((c) => c.name === 'death-smoke')).toHaveLength(6);
    expect(vfxGroup.getObjectByName('death-confetti')!.children).toHaveLength(18);
    const ghost = vfxGroup.getObjectByName('death-ghost')!;
    expect(ghost).toBeDefined();

    effects.update(1.0);
    expect(ghost.position.y).toBeGreaterThan(17);
    for (let i = 0; i < 10; i++) effects.update(0.1);
    expect(vfxGroup.children).toHaveLength(0);
    effects.dispose();
  });

  it('fires staggered flag-colored fireworks above the ball and cleans them up', () => {
    const effects = new EffectsRenderer();
    const vfxGroup = effects.group.getObjectByName('transient-vfx') as THREE.Group;
    effects.spawnFireworksVfx({ x: 64, y: 6, z: 64 }, ['#dc143c']);
    const bursts = vfxGroup.children.filter((c) => c.name === 'firework-burst') as THREE.Points[];
    expect(bursts).toHaveLength(FIREWORK_DELAYS.length);
    const disposed = bursts.map((b) => vi.spyOn(b.geometry, 'dispose'));

    effects.update(0.02);
    expect(bursts.map((b) => b.visible)).toEqual([true, false, false]);
    expect(bursts.every((b) => b.position.y > 6)).toBe(true);
    const colors = bursts[0].geometry.getAttribute('color');
    const red = new THREE.Color('#dc143c');
    expect(colors.getX(0)).toBeCloseTo(red.r, 4);
    expect(colors.getY(0)).toBeCloseTo(red.g, 4);
    expect(colors.getY(1)).toBeCloseTo(new THREE.Color('#ffd23f').g, 4); // gold mixed in

    for (let i = 0; i < 8; i++) effects.update(0.1);
    expect(bursts.every((b) => b.visible)).toBe(true);
    const at = bursts[0].geometry.getAttribute('position');
    expect(Math.hypot(at.getX(0), at.getY(0), at.getZ(0))).toBeGreaterThan(1);

    // Over before the next turn may start
    for (let i = 0; i < 12; i++) effects.update(0.1);
    expect(vfxGroup.children).toHaveLength(0);
    for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1);
    effects.dispose();
  });

  it('deduplicates splash VFX when UNIT_DROWNED and SPLASH occur at the same XZ in one batch', () => {
    const effects = new EffectsRenderer();
    const vfxGroup = effects.group.getObjectByName('transient-vfx') as THREE.Group;

    effects.handleEvents([
      { type: 'UNIT_DROWNED', unitId: 'u1', pos: { x: 40, y: 5.1, z: 42 } },
      { type: 'SPLASH', pos: { x: 40, y: 6.0, z: 42 } },
    ]);

    const ripples = vfxGroup.children.filter((c) => c.name === 'splash-ripple');
    const droplets = vfxGroup.children.filter((c) => c.name === 'splash-droplet');
    expect(ripples.length).toBe(1);
    expect(droplets.length).toBe(10);
    // Ripple spawns on the water surface (SPLASH.pos.y = 6.0)
    expect(ripples[0].position.y).toBeCloseTo(6.12, 2);

    // Standalone UNIT_DROWNED without SPLASH still spawns 1 splash
    effects.handleEvents([
      { type: 'UNIT_DROWNED', unitId: 'u2', pos: { x: 20, y: 6.0, z: 20 } },
    ]);
    expect(vfxGroup.children.filter((c) => c.name === 'splash-ripple').length).toBe(2);

    effects.dispose();
  });

  it('throws a smaller splash for a skip than for something sinking', () => {
    const drops = (event: SimEvent) => {
      const effects = new EffectsRenderer();
      effects.handleEvents([event]);
      const count = (effects.group.getObjectByName('transient-vfx') as THREE.Group).children.filter((c) => c.name === 'splash-droplet').length;
      effects.dispose();
      return count;
    };
    const small = drops({ type: 'SPLASH', pos: { x: 40, y: 6, z: 40 }, skip: 1 });
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(drops({ type: 'SPLASH', pos: { x: 40, y: 6, z: 40 } }));
  });

  it('floats airstrike preview markers on risen Sudden Death water over ocean and submerged terrain', () => {
    const grid = createFlatGrid(10); // terrain top at y = 11
    const effects = new EffectsRenderer();
    const risenWater = 16.0;

    // Target near island edge so some markers hit submerged terrain (y=11 < 16) and some hit open ocean
    effects.setAirstrikePreview(true, { x: 20.5, y: 11, z: 20.5 }, 0, grid, risenWater);

    const preview = effects.group.getObjectByName('airstrike-preview') as THREE.Group;
    const markersGroup = preview.getObjectByName('airstrike-markers') as THREE.Group;
    for (const marker of markersGroup.children) {
      expect(marker.position.y).toBeCloseTo(risenWater + 0.14, 3);
    }

    effects.dispose();
  });

  it('renders new weapon VFX events, Homing beacon, and Teleport preview without leaking', () => {
    const fx = new EffectsRenderer();
    fx.setHomingBeacon(true, { x: 64, y: 18, z: 64 });
    fx.setTeleportPreview(true, { x: 70, y: 16, z: 70 }, true);

    const beacon = fx.group.getObjectByName('homing-beacon') as THREE.Group;
    const tpPreview = fx.group.getObjectByName('teleport-preview') as THREE.Group;
    expect(beacon).toBeDefined();
    expect(beacon.visible).toBe(true);
    expect(tpPreview).toBeDefined();
    expect(tpPreview.visible).toBe(true);

    fx.setTeleportPreview(true, { x: 70, y: 16, z: 70 }, false);
    fx.setHomingBeacon(false, null);
    expect(beacon.visible).toBe(false);

    fx.handleEvents([
      { type: 'HOLY_CHOIR', pos: { x: 60, y: 15, z: 60 } },
      { type: 'SNIPER_TRACE', from: { x: 20, y: 16, z: 20 }, to: { x: 95, y: 16, z: 20 } },
      { type: 'TELEPORT', unitId: 'u1', from: { x: 20, y: 16, z: 20 }, to: { x: 70, y: 16, z: 70 } },
      { type: 'TOOL_TICK', tool: 'blowtorch', unitId: 'u1', pos: { x: 30, y: 16, z: 30 }, dir: { x: 1, y: 0, z: 0 }, active: true },
      { type: 'TOOL_TICK', tool: 'drill', unitId: 'u1', pos: { x: 32, y: 16, z: 30 }, dir: { x: 0, y: -1, z: 0 }, active: true },
      { type: 'TOOL_TICK', tool: 'jetpack', unitId: 'u1', pos: { x: 34, y: 20, z: 30 }, dir: { x: 0, y: 1, z: 0 }, active: true },
      { type: 'POLAND_ROCKET_APEX', pos: { x: 50, y: 48, z: 50 }, ownerId: 'u1' },
    ]);

    const vfxGroup = fx.group.getObjectByName('transient-vfx') as THREE.Group;
    expect(vfxGroup.children.length).toBeGreaterThan(5);

    fx.update(0.05);
    expect(() => fx.dispose()).not.toThrow();
  });

  it('syncs new projectile visuals (mortar, homing, banana, holy_grenade, poland_rocket) cleanly', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const fx = new EffectsRenderer();

    engine.projectiles.push(
      {
        id: 'p_mrt',
        weaponId: 'mortar',
        ownerId: 't0_u0',
        pos: { x: 60, y: 24, z: 60 },
        vel: { x: 8, y: 6, z: 0 },
        fuse: 6,
        age: 0.2,
        bounces: false,
        windFactor: 1,
        blastRadius: 3.5,
        maxDamage: 30,
        isMortarParent: true,
      },
      {
        id: 'p_hom',
        weaponId: 'homing',
        ownerId: 't0_u0',
        pos: { x: 62, y: 24, z: 60 },
        vel: { x: 10, y: 4, z: 2 },
        fuse: 7,
        age: 0.3,
        bounces: false,
        windFactor: 0,
        blastRadius: 4.5,
        maxDamage: 45,
        homingTarget: { x: 80, y: 16, z: 60 },
      },
      {
        id: 'p_ban',
        weaponId: 'banana',
        ownerId: 't0_u0',
        pos: { x: 64, y: 24, z: 60 },
        vel: { x: 5, y: 5, z: 1 },
        fuse: 3,
        age: 0.1,
        bounces: true,
        windFactor: 0,
        blastRadius: 5,
        maxDamage: 55,
        isBananaParent: true,
      },
      {
        id: 'p_ban_mini',
        weaponId: 'banana',
        ownerId: 't0_u0',
        pos: { x: 65, y: 24, z: 60 },
        vel: { x: -3, y: 6, z: 2 },
        fuse: 2.5,
        age: 0.1,
        bounces: true,
        windFactor: 0,
        blastRadius: 4,
        maxDamage: 45,
        isBomblet: true,
      },
      {
        id: 'p_holy',
        weaponId: 'holy_grenade',
        ownerId: 't0_u0',
        pos: { x: 66, y: 16, z: 60 },
        vel: { x: 0, y: 0, z: 0 },
        fuse: 1.0,
        age: 2.0,
        bounces: true,
        windFactor: 0,
        blastRadius: 8,
        maxDamage: 90,
        isHolyGrenade: true,
        holySinging: true,
      },
      {
        id: 'p_pol',
        weaponId: 'poland_rocket',
        ownerId: 't0_u0',
        pos: { x: 68, y: 35, z: 60 },
        vel: { x: 0, y: 14, z: 0 },
        fuse: 8,
        age: 0.8,
        bounces: false,
        windFactor: 0,
        blastRadius: 6,
        maxDamage: 75,
        polandPhase: 'climb',
      },
    );

    fx.syncEntities(engine, 1.2);
    const projGroup = fx.group.getObjectByName('projectiles') as THREE.Group;
    expect(projGroup.children.length).toBe(6);

    const miniBanana = projGroup.getObjectByName('proj-p_ban_mini')!;
    expect(miniBanana.scale.x).toBeCloseTo(0.62, 2);

    const holy = projGroup.getObjectByName('proj-p_holy')!;
    const halo = holy.getObjectByName('holy-halo');
    expect(halo).toBeDefined();
    expect(halo!.visible).toBe(true);

    // Tall 256×80×256 board airstrike preview hits roofs above y = 75
    const tallGrid = new VoxelGrid(256, 80, 256);
    for (let x = 124; x <= 132; x++) {
      for (let z = 124; z <= 132; z++) {
        tallGrid.set(x, 76, z, VoxelMaterial.ROCK);
      }
    }
    fx.setAirstrikePreview(true, { x: 128.5, y: 20, z: 128.5 }, 0, tallGrid, 8.0);
    const preview = fx.group.getObjectByName('airstrike-preview') as THREE.Group;
    const markers = preview.getObjectByName('airstrike-markers') as THREE.Group;
    expect(markers.children[2].position.y).toBeGreaterThan(76);

    fx.dispose();
  });

  it('gas cloud opacity steps down with turns left', () => {
    expect(gasCloudOpacityScale(4)).toBeCloseTo(1);
    expect(gasCloudOpacityScale(3)).toBeCloseTo(0.8);
    expect(gasCloudOpacityScale(2)).toBeCloseTo(0.6);
    expect(gasCloudOpacityScale(1)).toBeCloseTo(0.4);
    expect(gasCloudOpacityScale(9)).toBeCloseTo(1);
    expect(gasCloudOpacityScale(0)).toBeCloseTo(0.4);
    expect(gasCloudOpacityScale(NaN)).toBe(1);
  });

  it('a settled gas cloud stays visible and is drawn as the damage ellipsoid', () => {
    const engine = new MatchEngine(createTestConfig(), createFlatGrid(14));
    const fx = new EffectsRenderer();
    (engine.gasClouds as unknown as object[]).push({
      id: 'g_settled',
      ownerTeamIndex: 0,
      pos: { x: 40, y: 16, z: 40 },
      radius: 5.5,
      life: 0,
      maxLife: 3.2,
      affectedUnitIds: [],
      turnEndsLeft: 2,
    });
    fx.syncEntities(engine, 1, false, null);
    const hazards = fx.group.getObjectByName('hazards') as THREE.Group;
    const cloud = hazards.children.find(
      (c) => c.name.startsWith('gas-cloud-') && c.visible,
    ) as THREE.Group;
    expect(cloud).toBeDefined();
    expect(cloud.scale.x).toBeCloseTo(5.5, 3);
    expect(cloud.scale.y).toBeCloseTo(5.5 * GAS_CLOUD_VERTICAL_SCALE, 3);
    expect(cloud.scale.z).toBeCloseTo(5.5, 3);
    expect(cloud.children.length).toBe(1);
    const shellMesh = cloud.children[0] as THREE.Mesh;
    expect(shellMesh.name).toBe('gas-cloud-shell');
    expect(shellMesh.scale.x).toBe(1);
    expect(shellMesh.scale.y).toBe(1);
    expect(shellMesh.scale.z).toBe(1);
    // Visible from inside the cloud
    expect((shellMesh.material as THREE.Material).side).toBe(THREE.BackSide);
  });

  it('each gas cloud shell fades with its own turns left', () => {
    const engine = new MatchEngine(createTestConfig(), createFlatGrid(14));
    const fx = new EffectsRenderer();
    const mk = (id: string, x: number, turnEndsLeft: number) => ({
      id,
      ownerTeamIndex: 0,
      pos: { x, y: 16, z: 40 },
      radius: 5.5,
      life: 0,
      maxLife: 3.2,
      affectedUnitIds: [],
      turnEndsLeft,
    });
    (engine.gasClouds as unknown as object[]).push(mk('ga', 40, 4), mk('gb', 60, 1));
    fx.syncEntities(engine, 1, false, null);
    const hazards = fx.group.getObjectByName('hazards') as THREE.Group;
    const op = (name: string) =>
      (
        (hazards.getObjectByName(name) as THREE.Group).children.find(
          (c) => c.name === 'gas-cloud-shell',
        ) as THREE.Mesh
      ).material as THREE.MeshBasicMaterial;
    expect(op('gas-cloud-0').opacity).toBeCloseTo(0.12);
    expect(op('gas-cloud-1').opacity).toBeCloseTo(0.12 * 0.4);
  });

  it('syncs Wave 1 projectiles, pooled fire embers & gas clouds with fog gating and zero PointLights', () => {
    const grid = createFlatGrid(14);
    const config = createTestConfig();
    config.fogOfWar = true;
    config.fogVisionRadius = 18;
    const engine = new MatchEngine(config, grid);
    const fx = new EffectsRenderer();

    // Position Team 0 unit at (40, 16, 40) and update fog so (40, 16, 40) is visible and (96, 16, 96) is hidden
    engine.units[0].pos = { x: 40, y: 16, z: 40 };
    engine.units[1].pos = { x: 96, y: 16, z: 96 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    // Add Wave 1 projectiles
    engine.projectiles.push(
      {
        id: 'p_mol',
        weaponId: 'molotov',
        ownerId: 't0_u0',
        pos: { x: 42, y: 20, z: 40 },
        vel: { x: 5, y: 4, z: 0 },
        fuse: 6,
        age: 0.2,
        bounces: false,
        windFactor: 0.2,
        blastRadius: 3,
        maxDamage: 20,
        isMolotov: true,
      },
      {
        id: 'p_nap',
        weaponId: 'napalm_strike',
        ownerId: 't0_u0',
        pos: { x: 44, y: 38, z: 40 },
        vel: { x: 0, y: -14, z: 0 },
        fuse: 8,
        age: 0.4,
        bounces: false,
        windFactor: 0.2,
        blastRadius: 3.5,
        maxDamage: 25,
        isNapalmCanister: true,
      },
      {
        id: 'p_gas',
        weaponId: 'mustard_gas',
        ownerId: 't0_u0',
        pos: { x: 46, y: 20, z: 40 },
        vel: { x: 4, y: 3, z: 1 },
        fuse: 3,
        age: 0.1,
        bounces: true,
        windFactor: 0,
        blastRadius: 5.5,
        maxDamage: 10,
        isMustardGas: true,
      },
      {
        id: 'p_stk',
        weaponId: 'sticky_clay',
        ownerId: 't0_u0',
        pos: { x: 48, y: 16, z: 40 },
        vel: { x: 0, y: 0, z: 0 },
        fuse: 2.5,
        age: 0.5,
        bounces: false,
        windFactor: 0,
        blastRadius: 5.5,
        maxDamage: 55,
        isStickyClay: true,
        stuck: true,
      },
    );

    // Inject fire embers (1 visible to team 0, 1 hidden in fog) and gas clouds (1 visible, 1 hidden)
    const mutableEmbers = engine.fireEmbers as unknown as Array<{
      id: string;
      ownerTeamIndex: number;
      pos: Vec3;
      vel: Vec3;
      life: number;
      maxLife: number;
      grounded: boolean;
      lastScorchedKey: string | null;
      burnCooldowns: Record<string, number>;
    }>;
    mutableEmbers.push(
      {
        id: 'e_vis',
        ownerTeamIndex: 0,
        pos: { x: 41, y: 16, z: 40 },
        vel: { x: 0, y: 0, z: 0 },
        life: 2.5,
        maxLife: 3.0,
        grounded: true,
        lastScorchedKey: null,
        burnCooldowns: {},
      },
      {
        id: 'e_fog',
        ownerTeamIndex: 1,
        pos: { x: 96, y: 16, z: 96 },
        vel: { x: 0, y: 0, z: 0 },
        life: 2.5,
        maxLife: 3.0,
        grounded: true,
        lastScorchedKey: null,
        burnCooldowns: {},
      },
    );

    const mutableGas = engine.gasClouds as unknown as Array<{
      id: string;
      ownerTeamIndex: number;
      pos: Vec3;
      radius: number;
      life: number;
      maxLife: number;
      affectedUnitIds: string[];
      turnEndsLeft: number;
    }>;
    mutableGas.push(
      {
        id: 'g_vis',
        ownerTeamIndex: 0,
        pos: { x: 43, y: 16, z: 40 },
        radius: 5.5,
        life: 2.8,
        maxLife: 3.2,
        affectedUnitIds: [],
        turnEndsLeft: 4,
      },
      {
        id: 'g_fog',
        ownerTeamIndex: 1,
        pos: { x: 96, y: 16, z: 96 },
        radius: 5.5,
        life: 2.8,
        maxLife: 3.2,
        affectedUnitIds: [],
        turnEndsLeft: 4,
      },
    );

    // Sync with viewerTeam = 0 (fog gated)
    fx.syncEntities(engine, 1.0, false, 0);

    const projGroup = fx.group.getObjectByName('projectiles') as THREE.Group;
    expect(projGroup.children.length).toBe(4);

    const hazardGroup = fx.group.getObjectByName('hazards') as THREE.Group;
    expect(hazardGroup).toBeDefined();

    const visibleCloudsFog = hazardGroup.children.filter(
      (c) => c.name.startsWith('gas-cloud-') && c.visible,
    );
    expect(visibleCloudsFog.length).toBe(1);

    // Sync with viewerTeam = null (no fog gating -> both visible)
    fx.syncEntities(engine, 1.2, false, null);
    const visibleCloudsAll = hazardGroup.children.filter(
      (c) => c.name.startsWith('gas-cloud-') && c.visible,
    );
    expect(visibleCloudsAll.length).toBe(2);

    // Assert ZERO PointLights anywhere inside effects.group
    let pointLightCount = 0;
    fx.group.traverse((obj) => {
      if (obj instanceof THREE.PointLight) {
        pointLightCount++;
      }
    });
    expect(pointLightCount).toBe(0);

    // clear() hides all pooled hazards
    fx.clear();
    expect(hazardGroup.children.some((c) => c.visible)).toBe(false);
    expect(fx.particles.liveCounts()).toEqual({ fire: 0, smoke: 0, gas: 0 });

    expect(() => fx.dispose()).not.toThrow();
    expect(() => fx.dispose()).not.toThrow();
  });

  it('spawns and cleans up transient VFX for all 7 Wave 1 SimEvents and tints Napalm airstrike preview orange', () => {
    const grid = createFlatGrid(14);
    const fx = new EffectsRenderer();

    // Napalm preview orange tint (#f97316) and standard red restore (#ff2e2e)
    fx.setAirstrikePreview(true, { x: 64, y: 15, z: 64 }, 0, grid, 6.0, true);
    const preview = fx.group.getObjectByName('airstrike-preview') as THREE.Group;
    const ringMesh = preview.children.find((c) => c instanceof THREE.Mesh) as THREE.Mesh;
    const ringMat = ringMesh.material as THREE.MeshBasicMaterial;
    expect(ringMat.color.getHexString()).toBe('f97316');

    fx.setAirstrikePreview(true, { x: 64, y: 15, z: 64 }, 0, grid, 6.0, false);
    expect(ringMat.color.getHexString()).toBe('ff2e2e');

    // Trigger all 7 new SimEvents (including all 3 MELEE_STRIKE kinds)
    fx.handleEvents([
      { type: 'SMG_TRACE', from: { x: 30, y: 16, z: 30 }, to: { x: 60, y: 16, z: 30 } },
      { type: 'MELEE_STRIKE', kind: 'uppercut', unitId: 'u1', pos: { x: 40, y: 16, z: 40 }, dir: { x: 1, y: 0, z: 0 }, hitUnitId: 'u2' },
      { type: 'MELEE_STRIKE', kind: 'poke', unitId: 'u1', pos: { x: 42, y: 16, z: 40 }, dir: { x: 1, y: 0, z: 0 }, hitUnitId: 'u2' },
      { type: 'MELEE_STRIKE', kind: 'battle_axe', unitId: 'u1', pos: { x: 44, y: 16, z: 40 }, dir: { x: 0, y: 0, z: 1 }, hitUnitId: 'u2' },
      { type: 'FIRE_SHATTER', pos: { x: 50, y: 16, z: 50 }, count: 14 },
      { type: 'GAS_RELEASE', pos: { x: 55, y: 16, z: 55 }, radius: 5.5 },
      { type: 'FIRE_TICK', unitId: 'u2', pos: { x: 52, y: 16, z: 50 }, amount: 4 },
      { type: 'POISON_TICK', unitId: 'u2', pos: { x: 56, y: 16, z: 55 }, amount: 5 },
      { type: 'STICKY_ATTACH', pos: { x: 60, y: 16, z: 60 } },
    ]);

    const vfxGroup = fx.group.getObjectByName('transient-vfx') as THREE.Group;
    expect(vfxGroup.getObjectByName('smg-trace')).toBeDefined();
    expect(vfxGroup.getObjectByName('uppercut-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('poke-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('battle-axe-cleave')).toBeDefined();
    const live = fx.particles.liveCounts();
    expect(live.fire).toBeGreaterThan(0);
    expect(live.gas).toBeGreaterThan(0);
    expect(vfxGroup.getObjectByName('gas-release-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('fire-tick-spark')).toBeDefined();
    expect(vfxGroup.getObjectByName('poison-tick-bubble')).toBeDefined();
    expect(vfxGroup.getObjectByName('sticky-attach-puff')).toBeDefined();

    // Advance time until all transient VFX expire and dispose
    for (let i = 0; i < 40; i++) {
      fx.update(0.05);
    }
    expect(vfxGroup.children.length).toBe(0);

    expect(() => fx.dispose()).not.toThrow();
  });

  const pushEmber = (engine: MatchEngine, id: string, pos: Vec3, life = 4) => {
    (engine.fireEmbers as unknown as object[]).push({
      id,
      ownerTeamIndex: 0,
      pos,
      vel: { x: 0, y: 0, z: 0 },
      life,
      maxLife: FIRE_EMBER_LIFETIME,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: {},
    });
  };

  it('fire shatter bursts particles that burn out', () => {
    const fx = new EffectsRenderer();
    fx.handleEvents([{ type: 'FIRE_SHATTER', pos: { x: 50, y: 16, z: 50 }, count: 6 }]);
    const live = fx.particles.liveCounts();
    expect(live.fire).toBeGreaterThanOrEqual(80);
    expect(live.smoke).toBeGreaterThanOrEqual(10);

    for (let i = 0; i < 30; i++) fx.update(0.1);
    const after = fx.particles.liveCounts();
    expect(after.fire).toBe(0);
    expect(after.smoke).toBe(0);
    fx.dispose();
  });

  it('hazard particles never come from fog-hidden fire or gas, a pause emits nothing, and a viewer change clears them', () => {
    const run = (opts: { paused?: boolean; fogged?: boolean }) => {
      const config = createTestConfig();
      config.fogOfWar = true;
      config.fogVisionRadius = 18;
      const engine = new MatchEngine(config, createFlatGrid(14));
      engine.units[0].pos = { x: 40, y: 16, z: 40 };
      engine.units[1].pos = { x: 96, y: 16, z: 96 };
      engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
      for (let i = 0; i < 36; i++) {
        pushEmber(
          engine,
          `e${i}`,
          opts.fogged ? { x: 96, y: 16, z: 96 } : { x: 30 + i * 2, y: 15.1, z: 40 },
        );
      }
      (engine.gasClouds as unknown as object[]).push({
        id: 'g0',
        ownerTeamIndex: 0,
        pos: opts.fogged ? { x: 96, y: 16, z: 96 } : { x: 40, y: 16, z: 40 },
        radius: 5.5,
        life: 2.8,
        maxLife: 3.2,
        affectedUnitIds: [],
        turnEndsLeft: 4,
      });
      const fx = new EffectsRenderer();
      let time = 1;
      for (let frame = 0; frame < 120; frame++) {
        fx.syncEntities(engine, time, false, 0);
        fx.update(opts.paused ? 0 : 1 / 60);
        time += 1 / 60;
      }
      return { fx, engine, time };
    };

    const fogged = run({ fogged: true });
    expect(fogged.fx.particles.liveCounts()).toEqual({ fire: 0, smoke: 0, gas: 0 });
    fogged.fx.dispose();

    const paused = run({ paused: true });
    expect(paused.fx.particles.liveCounts()).toEqual({ fire: 0, smoke: 0, gas: 0 });
    paused.fx.dispose();

    const live = run({});
    const counts = live.fx.particles.liveCounts();
    expect(counts.fire).toBeGreaterThan(0);
    expect(counts.smoke).toBeGreaterThan(0);
    expect(counts.gas).toBeGreaterThan(0);

    // Hot-seat handover to the all-seeing viewer prewarms the gas at once, before any update.
    live.fx.syncEntities(live.engine, live.time, false, null);
    expect(live.fx.particles.liveCounts().gas).toBeGreaterThan(100); // ~264 spawned, minus the part inside solid ground

    live.fx.syncEntities(live.engine, live.time, false, 1);
    expect(live.fx.particles.liveCounts()).toEqual({ fire: 0, smoke: 0, gas: 0 });
    live.fx.dispose();
  });

  it('syncs all 5 critter kinds in critterGroup, animates flying hussar wings, and respects fog of war', () => {
    const grid = createFlatGrid(14);
    const config = createTestConfig();
    config.fogOfWar = true;
    config.fogVisionRadius = 18;
    const engine = new MatchEngine(config, grid);
    const fx = new EffectsRenderer();

    // Team 0 unit at (40, 16, 40), Team 1 unit at (96, 16, 96)
    engine.units[0].pos = { x: 40, y: 16, z: 40 };
    engine.units[1].pos = { x: 96, y: 16, z: 96 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const makeCritter = (
      id: string,
      kind: 'ram' | 'hussar' | 'babushka' | 'bison' | 'falcon',
      ownerTeamIndex: number,
      pos: Vec3,
      overrides: Partial<{ yaw: number; pitch: number; flying: boolean; flightAge: number }> = {},
    ) => ({
      id,
      kind,
      ownerId: ownerTeamIndex === 0 ? 't0_u0' : 't1_u0',
      ownerTeamIndex,
      pos,
      vel: { x: 0, y: 0, z: 0 },
      yaw: overrides.yaw ?? 0,
      pitch: overrides.pitch ?? 0,
      age: 0.5,
      fuse: 6,
      grounded: !(overrides.flying ?? false),
      flying: overrides.flying ?? false,
      flightAge: overrides.flightAge ?? 0,
      hopCooldown: 0.2,
      wallBounceCooldown: 0,
      blastRadius: 4.5,
      maxDamage: 55,
      knockbackStrength: 20,
    });

    const mutableCritters = engine.activeCritters as unknown as Array<ReturnType<typeof makeCritter>>;
    const hussar = makeCritter('c_hussar', 'hussar', 0, { x: 42, y: 18, z: 40 }, { flying: false, yaw: 0.5 });
    mutableCritters.push(
      makeCritter('c_ram', 'ram', 0, { x: 41, y: 16, z: 40 }),
      hussar,
      makeCritter('c_babushka', 'babushka', 0, { x: 43, y: 16, z: 40 }),
      makeCritter('c_bison', 'bison', 0, { x: 96, y: 16, z: 96 }), // Friendly far away -> always visible to Team 0
      makeCritter('c_falcon_enemy', 'falcon', 1, { x: 96, y: 24, z: 96 }, { flying: true, pitch: 0.2 }), // Enemy in fog -> hidden from Team 0
    );

    fx.syncEntities(engine, 0.15, false, 0);

    const critterGroup = fx.group.getObjectByName('critters') as THREE.Group;
    expect(critterGroup).toBeDefined();
    expect(critterGroup.children.length).toBe(5);

    const ramMesh = critterGroup.getObjectByName('critter-c_ram') as THREE.Group;
    const hussarMesh = critterGroup.getObjectByName('critter-c_hussar') as THREE.Group;
    const babushkaMesh = critterGroup.getObjectByName('critter-c_babushka') as THREE.Group;
    const bisonMesh = critterGroup.getObjectByName('critter-c_bison') as THREE.Group;
    const enemyFalconMesh = critterGroup.getObjectByName('critter-c_falcon_enemy') as THREE.Group;

    expect(ramMesh).toBeDefined();
    expect(hussarMesh).toBeDefined();
    expect(babushkaMesh).toBeDefined();
    expect(bisonMesh).toBeDefined();
    expect(enemyFalconMesh).toBeDefined();

    // Fog gating: friendly bison far away is visible; enemy falcon in fog is hidden
    expect(bisonMesh.visible).toBe(true);
    expect(enemyFalconMesh.visible).toBe(false);

    // Babushka playful waddle roll at t = 0.15 (sin(1.5) != 0)
    expect(Math.abs(babushkaMesh.rotation.z)).toBeGreaterThan(0.05);

    // ViewerTeam = null shows all critters including enemy falcon
    fx.syncEntities(engine, 0.15, false, null);
    expect(enemyFalconMesh.visible).toBe(true);

    // Flying hussar wing spread + dynamic flapping animation & pitch tilt
    const wingLeft = hussarMesh.getObjectByName('wing-left')!;
    const wingRight = hussarMesh.getObjectByName('wing-right')!;
    expect(wingLeft).toBeDefined();
    expect(wingRight).toBeDefined();
    const foldedRotY = wingLeft.rotation.y;

    hussar.flying = true;
    hussar.pitch = 0.35;
    fx.syncEntities(engine, 1.0, false, 0);
    expect(hussarMesh.rotation.x).toBeCloseTo(-0.35, 3);
    expect(wingLeft.rotation.y).not.toBeCloseTo(foldedRotY, 2);
    const flapAtT1 = wingLeft.rotation.z;

    fx.syncEntities(engine, 1.07, false, 0);
    const flapAtT2 = wingLeft.rotation.z;
    expect(Math.abs(flapAtT2 - flapAtT1)).toBeGreaterThan(0.15);

    // Removing critters from engine removes their meshes without disposing shared assets
    mutableCritters.length = 0;
    fx.syncEntities(engine, 1.2, false, 0);
    expect(critterGroup.children.length).toBe(0);

    // Re-adding after removal still works cleanly (proves shared geometries/materials were not prematurely disposed)
    mutableCritters.push(makeCritter('c_ram_2', 'ram', 0, { x: 41, y: 16, z: 40 }));
    fx.syncEntities(engine, 1.3, false, 0);
    expect(critterGroup.children.length).toBe(1);

    fx.clear();
    expect(critterGroup.children.length).toBe(0);
    expect(() => fx.dispose()).not.toThrow();
    expect(() => fx.dispose()).not.toThrow();
  });

  it('spawns and cleans up transient VFX for CRITTER_HOP, CRITTER_WING_DEPLOY feather burst, and CRITTER_LAUNCH', () => {
    const fx = new EffectsRenderer();
    const vfxGroup = fx.group.getObjectByName('transient-vfx') as THREE.Group;

    fx.handleEvents([
      { type: 'CRITTER_HOP', kind: 'ram', pos: { x: 50, y: 16, z: 50 } },
      { type: 'CRITTER_WING_DEPLOY', critterId: 'c_h1', pos: { x: 54, y: 18, z: 52 } },
      { type: 'CRITTER_LAUNCH', kind: 'falcon', pos: { x: 58, y: 17, z: 54 } },
    ]);

    expect(vfxGroup.getObjectByName('critter-hop-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('hussar-wing-ring')).toBeDefined();
    expect(vfxGroup.children.filter((c) => c.name === 'hussar-feather').length).toBeGreaterThanOrEqual(8);
    expect(vfxGroup.getObjectByName('critter-launch-puff')).toBeDefined();

    for (let i = 0; i < 40; i++) {
      fx.update(0.05);
    }
    expect(vfxGroup.children.length).toBe(0);

    expect(() => fx.dispose()).not.toThrow();
  });

  it('renders voxel-accurate Steel Bridge ghost preview with valid/invalid material swap and zero allocations', () => {
    const fx = new EffectsRenderer();
    const preview = fx.group.getObjectByName('bridge-preview') as THREE.Group;
    expect(preview).toBeDefined();
    expect(preview.visible).toBe(false);
    expect(preview.children.length).toBe(80);

    const sampleVoxels: Vec3[] = [
      { x: 60, y: 15, z: 64 },
      { x: 61, y: 15, z: 64 },
      { x: 62, y: 15, z: 64 },
      { x: 63, y: 15, z: 64 },
      { x: 64, y: 15, z: 64 },
    ];

    // Valid placement -> green #22c55e, opacity 0.38, positioned at v + 0.5
    fx.setBridgePreview(true, sampleVoxels, true);
    expect(preview.visible).toBe(true);
    const visibleValid = preview.children.filter((c) => c.visible) as THREE.Mesh[];
    expect(visibleValid.length).toBe(5);
    expect(visibleValid[0].position.x).toBeCloseTo(60.5, 4);
    expect(visibleValid[0].position.y).toBeCloseTo(15.5, 4);
    expect(visibleValid[0].position.z).toBeCloseTo(64.5, 4);
    expect(visibleValid[0].scale.x).toBeCloseTo(1.02, 4);
    const validMat = visibleValid[0].material as THREE.MeshBasicMaterial;
    expect(validMat.color.getHexString()).toBe('22c55e');
    expect(validMat.opacity).toBeCloseTo(0.38, 3);
    expect(validMat.depthWrite).toBe(false);

    // Invalid placement -> red #ef4444, opacity 0.38
    fx.setBridgePreview(true, sampleVoxels, false);
    expect(preview.visible).toBe(true);
    const invalidMat = visibleValid[0].material as THREE.MeshBasicMaterial;
    expect(invalidMat).not.toBe(validMat);
    expect(invalidMat.color.getHexString()).toBe('ef4444');
    expect(invalidMat.opacity).toBeCloseTo(0.38, 3);
    expect(invalidMat.depthWrite).toBe(false);

    // Exceeding pool cap of 80 clamps cleanly without allocating new meshes
    const hugeVoxels: Vec3[] = Array.from({ length: 100 }, (_, i) => ({ x: i, y: 15, z: 64 }));
    fx.setBridgePreview(true, hugeVoxels, true);
    expect(preview.children.length).toBe(80);
    expect(preview.children.filter((c) => c.visible).length).toBe(80);

    // Empty voxels or visible=false hides preview
    fx.setBridgePreview(true, [], true);
    expect(preview.visible).toBe(false);

    fx.setBridgePreview(true, sampleVoxels, true);
    expect(preview.visible).toBe(true);
    fx.setBridgePreview(false, sampleVoxels, true);
    expect(preview.visible).toBe(false);

    // clear() hides preview
    fx.setBridgePreview(true, sampleVoxels, true);
    fx.clear();
    expect(preview.visible).toBe(false);

    const validDisposeSpy = vi.spyOn(validMat, 'dispose');
    const invalidDisposeSpy = vi.spyOn(invalidMat, 'dispose');
    expect(() => fx.dispose()).not.toThrow();
    expect(() => fx.dispose()).not.toThrow();
    expect(validDisposeSpy).toHaveBeenCalledTimes(1);
    expect(invalidDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it('shows Glide Chute canopy when activeTool is parachute and respects hideActiveAim and Fog of War', () => {
    const grid = createFlatGrid(14);
    const config = createTestConfig();
    config.fogOfWar = true;
    config.fogVisionRadius = 18;
    const engine = new MatchEngine(config, grid);
    const fx = new EffectsRenderer();

    const canopy = fx.group.getObjectByName('glide-chute-canopy') as THREE.Group;
    expect(canopy).toBeDefined();
    expect(canopy.visible).toBe(false);

    // Position Team 0 active unit at (40, 22, 40) and Team 1 unit far away in fog at (96, 16, 96)
    const active = engine.getActiveUnit()!;
    active.pos = { x: 40, y: 22, z: 40 };
    engine.units[1].pos = { x: 96, y: 16, z: 96 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    // Without activeTool parachute -> hidden
    engine.activeTool = null;
    fx.syncEntities(engine, 0.5, false, null);
    expect(canopy.visible).toBe(false);

    // With activeTool parachute -> visible above active unit with gentle sway
    engine.activeTool = { kind: 'parachute' };
    fx.syncEntities(engine, 0.4, false, null);
    expect(canopy.visible).toBe(true);
    expect(canopy.position.x).toBeCloseTo(40, 4);
    expect(canopy.position.y).toBeCloseTo(24.3, 4);
    expect(canopy.position.z).toBeCloseTo(40, 4);
    expect(canopy.rotation.z).toBeCloseTo(Math.sin(0.4 * 3.5) * 0.08, 4);

    // FPS self-view (hideActiveAim = true) -> hidden!
    fx.syncEntities(engine, 0.5, true, null);
    expect(canopy.visible).toBe(false);

    // Fog of War: hidden from Team 1 (out of vision), visible to Team 0 (own unit)
    fx.syncEntities(engine, 0.6, false, 1);
    expect(canopy.visible).toBe(false);
    fx.syncEntities(engine, 0.6, false, 0);
    expect(canopy.visible).toBe(true);

    // Dead active unit -> hidden
    active.alive = false;
    fx.syncEntities(engine, 0.7, false, null);
    expect(canopy.visible).toBe(false);

    // clear() hides canopy
    active.alive = true;
    fx.syncEntities(engine, 0.8, false, null);
    expect(canopy.visible).toBe(true);
    fx.clear();
    expect(canopy.visible).toBe(false);

    // Every unique geometry & material on the canopy is disposed exactly once
    const uniqueDisposables = new Set<{ dispose(): void }>();
    for (const child of canopy.children) {
      if (child instanceof THREE.Mesh) {
        uniqueDisposables.add(child.geometry);
        if (child.material instanceof THREE.Material) {
          uniqueDisposables.add(child.material);
        }
      }
    }
    expect(uniqueDisposables.size).toBeGreaterThanOrEqual(5);
    const disposeSpies = Array.from(uniqueDisposables).map((res) => vi.spyOn(res, 'dispose'));

    expect(() => fx.dispose()).not.toThrow();
    expect(() => fx.dispose()).not.toThrow();
    for (const spy of disposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });

  it('spawns and cleans up transient VFX for BRIDGE_PLACED, CHUTE_DEPLOYED, BUFF_ACTIVATED (3 kinds), and UNIT_THAWED', () => {
    const fx = new EffectsRenderer();
    const vfxGroup = fx.group.getObjectByName('transient-vfx') as THREE.Group;

    fx.handleEvents([
      { type: 'BRIDGE_PLACED', pos: { x: 50, y: 15, z: 50 }, yaw: 0, shape: 'flat', voxelCount: 24 },
      { type: 'CHUTE_DEPLOYED', unitId: 'u1', pos: { x: 52, y: 20, z: 50 } },
      { type: 'BUFF_ACTIVATED', kind: 'freeze', unitId: 'u1', teamIndex: 0, pos: { x: 54, y: 16, z: 50 } },
      { type: 'BUFF_ACTIVATED', kind: 'low_gravity', unitId: 'u1', teamIndex: 0, pos: { x: 56, y: 16, z: 50 } },
      { type: 'BUFF_ACTIVATED', kind: 'double_damage', unitId: 'u1', teamIndex: 0, pos: { x: 58, y: 16, z: 50 } },
      { type: 'UNIT_THAWED', unitId: 'u1', pos: { x: 60, y: 16, z: 50 } },
    ]);

    expect(vfxGroup.getObjectByName('bridge-placed-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('bridge-placed-dust')).toBeDefined();
    const chuteRing = vfxGroup.getObjectByName('chute-deployed-ring') as THREE.Mesh;
    expect(chuteRing).toBeDefined();
    expect(chuteRing.position.y).toBeCloseTo(21.8, 3);
    expect(vfxGroup.getObjectByName('buff-freeze-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('buff-lowg-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('buff-overcharge-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('buff-overcharge-spark')).toBeDefined();
    expect(vfxGroup.getObjectByName('unit-thawed-shard')).toBeDefined();

    // Spy on transient material disposal
    const matSpies: ReturnType<typeof vi.spyOn>[] = [];
    for (const child of vfxGroup.children) {
      if (child instanceof THREE.Mesh && child.material instanceof THREE.Material) {
        matSpies.push(vi.spyOn(child.material, 'dispose'));
      }
    }
    expect(matSpies.length).toBeGreaterThanOrEqual(8);

    // Advance until all transient VFX expire
    for (let i = 0; i < 40; i++) {
      fx.update(0.05);
    }
    expect(vfxGroup.children.length).toBe(0);
    for (const spy of matSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    expect(() => fx.dispose()).not.toThrow();
  });

  it('hides 3D aim arrow and trajectory dots on remote human turns when isLocalPlayerControllingTurn() is false', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    engine.phase = 'ACTING';
    engine.selectedWeapon = 'bazooka';

    const fx = new EffectsRenderer();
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
      getViewerTeamIndex: () => null,
      getHazardFocusPoint: () => engine.getHazardFocusPoint(),
      getControlledCritter: () => engine.getControlledCritter(),
      getCritterFocusPoint: () => engine.getCritterFocusPoint(),
      getDisasterFocusPoint: () => engine.getDisasterFocusPoint(),
      getFortFocusPoint: () => null,
      validateTeleportTarget: (hp, hn, vt) => engine.validateTeleportTarget(hp, hn, vt),
      getLocalTeamIndex: () => 1,
      isLocalPlayerControllingTurn: () => false,
    };

    fx.syncEntities(remoteView, 0.6, false, null);
    const aimGroup = fx.group.getObjectByName('aim-indicator') as THREE.Group;
    expect(aimGroup.visible).toBe(false);

    fx.dispose();
  });

  it('renders setSuperStrikePreview with distinct gold/cyan/red rings, radii, and surface snapping', () => {
    const grid = createFlatGrid(14);
    const fx = new EffectsRenderer();

    fx.setSuperStrikePreview(true, 'obelisk', { x: 64, y: 15, z: 64 }, grid);
    const preview = fx.group.getObjectByName('super-strike-preview') as THREE.Group;
    expect(preview).toBeDefined();
    expect(preview.visible).toBe(true);
    expect(preview.position.x).toBeCloseTo(64, 2);
    expect(preview.position.y).toBeCloseTo(15.18, 2);
    expect(preview.position.z).toBeCloseTo(64, 2);

    const outerRing = preview.getObjectByName('super-preview-outer-ring') as THREE.Mesh;
    const innerRing = preview.getObjectByName('super-preview-inner-ring') as THREE.Mesh;
    const beam = preview.getObjectByName('super-preview-beam') as THREE.Mesh;
    expect(outerRing.scale.x).toBeCloseTo(8.85, 2);
    expect(innerRing.visible).toBe(true);
    expect(innerRing.scale.x).toBeCloseTo(6.0, 2);
    expect((outerRing.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('facc15');
    expect(beam.visible).toBe(false);

    // Orbital laser -> cyan ring (~3.6v) + vertical targeting beam
    fx.setSuperStrikePreview(true, 'orbital_laser', { x: 50, y: 15, z: 50 }, null);
    expect(preview.visible).toBe(true);
    expect(preview.position.y).toBeCloseTo(15.18, 2);
    expect(outerRing.scale.x).toBeCloseTo(3.6, 2);
    expect((outerRing.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('38bdf8');
    expect(beam.visible).toBe(true);

    // 500KG Bomb -> red outer ~14.25v + inner 10.0v
    fx.setSuperStrikePreview(true, 'bomb_500kg', { x: 70, y: 20, z: 70 });
    expect(preview.visible).toBe(true);
    expect(outerRing.scale.x).toBeCloseTo(14.25, 2);
    expect(innerRing.visible).toBe(true);
    expect(innerRing.scale.x).toBeCloseTo(10.0, 2);
    expect((outerRing.material as THREE.MeshBasicMaterial).color.getHexString()).toBe('ef4444');
    expect(beam.visible).toBe(false);

    // Hide cleanly when invisible or null
    fx.setSuperStrikePreview(false, 'bomb_500kg', { x: 70, y: 20, z: 70 });
    expect(preview.visible).toBe(false);
    fx.setSuperStrikePreview(true, null, null);
    expect(preview.visible).toBe(false);

    expect(() => fx.dispose()).not.toThrow();
  });

  it('syncs disaster meshes (obelisk, orbital_laser lock/beam, bomb_500kg beacon/falling/embedded) with Fog gating and cleans up on removal', () => {
    const grid = createFlatGrid(14);
    const config = createTestConfig();
    config.fogOfWar = true;
    config.fogVisionRadius = 18;
    const engine = new MatchEngine(config, grid);
    engine.units[0].pos = { x: 40, y: 16, z: 40 };
    engine.units[1].pos = { x: 96, y: 16, z: 96 };
    engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);

    const makeD = (overrides: Partial<DisasterState>): DisasterState => ({
      id: 'd1',
      kind: 'obelisk',
      ownerId: 't0_u0',
      ownerTeamIndex: 0,
      phase: 'falling',
      timer: 0,
      age: 0.2,
      target: { x: 42, y: 15, z: 40 },
      pos: { x: 42, y: 30, z: 40 },
      vel: { x: 0, y: -30, z: 0 },
      slamsLeft: 6,
      tickTimer: 0,
      meteorsLeft: 0,
      meteorTargets: [],
      remainingCap: {},
      burnCooldowns: {},
      carveFloorY: 0,
      ...overrides,
    });

    const mutableDisasters = engine.activeDisasters as unknown as DisasterState[];
    mutableDisasters.push(
      makeD({ id: 'd_ob_vis', kind: 'obelisk', ownerTeamIndex: 0, pos: { x: 42, y: 30, z: 40 } }),
      makeD({
        id: 'd_ob_fog',
        kind: 'obelisk',
        ownerId: 't1_u0',
        ownerTeamIndex: 1,
        target: { x: 96, y: 15, z: 96 },
        pos: { x: 96, y: 30, z: 96 },
      }),
      makeD({
        id: 'd_laser',
        kind: 'orbital_laser',
        ownerTeamIndex: 0,
        phase: 'lock',
        target: { x: 45, y: 15, z: 42 },
        pos: { x: 45, y: 15, z: 42 },
      }),
      makeD({
        id: 'd_bomb',
        kind: 'bomb_500kg',
        ownerTeamIndex: 0,
        phase: 'beacon',
        target: { x: 48, y: 15, z: 40 },
        pos: { x: 48, y: 15, z: 40 },
      }),
    );

    const fx = new EffectsRenderer();
    fx.syncEntities(engine, 1.0, false, 0);

    const disasterGroup = fx.group.getObjectByName('disasters') as THREE.Group;
    expect(disasterGroup).toBeDefined();
    expect(disasterGroup.children.length).toBe(4);

    // Fog gating: viewerTeam 0 sees own disasters, enemy obelisk in fog is hidden
    expect(disasterGroup.getObjectByName('disaster-d_ob_vis')!.visible).toBe(true);
    expect(disasterGroup.getObjectByName('disaster-d_ob_fog')!.visible).toBe(false);

    // Orbital laser lock phase shows lock reticle, hides beam
    const laserObj = disasterGroup.getObjectByName('disaster-d_laser')!;
    expect(laserObj.getObjectByName('laser-lock')!.visible).toBe(true);
    expect(laserObj.getObjectByName('laser-beam')!.visible).toBe(false);

    // Transition laser to beam phase -> beam visible extending up to grid.sizeY + 30
    mutableDisasters[2].phase = 'beam';
    mutableDisasters[2].pos = { x: 45, y: 12, z: 42 };
    // Transition bomb through falling and embedded
    mutableDisasters[3].phase = 'falling';
    mutableDisasters[3].pos = { x: 48, y: 40, z: 40 };
    mutableDisasters[3].vel = { x: 0, y: -50, z: 18 };
    fx.syncEntities(engine, 1.5, false, 0);

    expect(laserObj.getObjectByName('laser-lock')!.visible).toBe(false);
    expect(laserObj.getObjectByName('laser-beam')!.visible).toBe(true);
    const bombObj = disasterGroup.getObjectByName('disaster-d_bomb')!;
    expect(bombObj.getObjectByName('bomb-beacon')!.visible).toBe(false);
    expect(bombObj.getObjectByName('bomb-warhead')!.visible).toBe(true);
    expect(bombObj.getObjectByName('bomb-trail')!.visible).toBe(true);
    expect(bombObj.getObjectByName('bomb-glint')!.visible).toBe(false);

    // Embedded phase: trail hidden, warning glint visible
    mutableDisasters[3].phase = 'embedded';
    mutableDisasters[3].pos = { x: 48, y: 15, z: 40 };
    mutableDisasters[3].vel = { x: 0, y: 0, z: 0 };
    fx.syncEntities(engine, 2.0, false, 0);
    expect(bombObj.getObjectByName('bomb-trail')!.visible).toBe(false);
    expect(bombObj.getObjectByName('bomb-glint')!.visible).toBe(true);

    // Removing disasters cleans up meshes
    mutableDisasters.length = 0;
    fx.syncEntities(engine, 2.5, false, 0);
    expect(disasterGroup.children.length).toBe(0);

    fx.dispose();
  });

  it('renders molten meteor projectile mesh and Wave 4 transient VFX (including 500KG mushroom cloud and nuke flash) with strict disposal', () => {
    const grid = createFlatGrid(14);
    const engine = new MatchEngine(createTestConfig(), grid);
    const fx = new EffectsRenderer();

    // Meteor projectile mesh
    engine.projectiles.push({
      id: 'p_meteor_1',
      weaponId: 'meteor_barrage',
      ownerId: 't0_u0',
      pos: { x: 64, y: 45, z: 64 },
      vel: { x: 14, y: -32, z: 8 },
      fuse: 8,
      age: 0.3,
      bounces: false,
      windFactor: 0,
      blastRadius: 4.5,
      maxDamage: 45,
      isMeteor: true,
    });
    fx.syncEntities(engine, 0.5, false, null);
    const projGroup = fx.group.getObjectByName('projectiles') as THREE.Group;
    const meteorMesh = projGroup.getObjectByName('proj-p_meteor_1')!;
    expect(meteorMesh).toBeDefined();
    expect(meteorMesh.getObjectByName('meteor-core')).toBeDefined();
    expect(meteorMesh.getObjectByName('meteor-tail')).toBeDefined();

    // All Wave 4 transient VFX events + 500KG mushroom cloud (radius >= 9.5)
    fx.handleEvents([
      { type: 'DISASTER_WARNING', kind: 'bomb_500kg', pos: { x: 60, y: 15, z: 60 }, ownerTeamIndex: 0 },
      { type: 'OBELISK_SLAM', pos: { x: 55, y: 15, z: 55 } },
      { type: 'LASER_TICK', pos: { x: 58, y: 14, z: 58 }, topY: 16 },
      { type: 'BOMB_EMBEDDED', pos: { x: 60, y: 15, z: 60 } },
      { type: 'EXPLOSION', pos: { x: 60, y: 15, z: 60 }, radius: 10.0, maxDamage: 100, rubble: [] },
      { type: 'NUKE_DETONATED', waterLevel: 9.5, teamIndex: 0 },
    ]);

    const vfxGroup = fx.group.getObjectByName('transient-vfx') as THREE.Group;
    expect(vfxGroup.getObjectByName('disaster-warning-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('obelisk-slam-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('laser-tick-flash')).toBeDefined();
    expect(vfxGroup.getObjectByName('bomb-embedded-ring')).toBeDefined();
    expect(vfxGroup.getObjectByName('mushroom-cloud')).toBeDefined();
    expect(vfxGroup.getObjectByName('nuke-flash')).toBeDefined();

    // Spy on per-instance materials inside mushroom-cloud and nuke-flash to verify disposal on expiry
    const matSpies: Array<ReturnType<typeof vi.spyOn>> = [];
    for (const name of ['mushroom-cloud', 'nuke-flash', 'obelisk-slam-ring', 'laser-tick-flash', 'bomb-embedded-ring']) {
      const obj = vfxGroup.getObjectByName(name)!;
      obj.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material instanceof THREE.Material) {
          matSpies.push(vi.spyOn(child.material, 'dispose'));
        }
      });
    }
    expect(matSpies.length).toBeGreaterThanOrEqual(6);

    // Step past 2.5s so all transient VFX (including 2.2s mushroom cloud) expire and dispose
    for (let i = 0; i < 60; i++) {
      fx.update(0.05);
    }
    expect(vfxGroup.children.length).toBe(0);
    for (const spy of matSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }

    expect(() => fx.dispose()).not.toThrow();
  });

  it('draws the Pogo Stick under its rider, squashed against the ground on landing', () => {
    const engine = new MatchEngine(createTestConfig(), createFlatGrid(14));
    const active = engine.getActiveUnit()!;
    engine.phase = 'ACTING';
    const fx = new EffectsRenderer();
    const stick = fx.group.getObjectByName('pogo-stick')!;
    const ground = engine.grid.floorBelow(40, 30, 40) + 1;
    const at = (above: number) => {
      active.pos = { x: 40, y: ground + above, z: 40 };
      fx.syncEntities(engine, 0);
      return stick.position.y;
    };
    at(6);
    expect(stick.visible).toBe(false);

    engine.activeTool = { kind: 'pogo', bounce: 0, topY: 20 };
    expect(at(6)).toBeCloseTo(ground + 6 - 1.8, 5); // hangs a full spring below the ball
    expect(stick.visible).toBe(true);
    expect(at(1.2)).toBeCloseTo(ground, 5); // never through the ground
    expect(at(0.9)).toBeCloseTo(ground, 5);

    fx.syncEntities(engine, 0, true);
    expect(stick.visible).toBe(false); // not in your face in the FPS view
    fx.dispose();
  });

  describe('rope', () => {
    function ropeEngine() {
      const engine = new MatchEngine(createTestConfig(), createFlatGrid(14));
      const active = engine.getActiveUnit()!;
      active.pos = { x: 40, y: 22, z: 40 };
      engine.phase = 'ACTING';
      return { engine, active, fx: new EffectsRenderer() };
    }
    const ropeTool = (pivots: Array<{ x: number; y: number; z: number }>) => ({
      kind: 'rope' as const,
      pivots,
      length: 5,
      pull: 0,
      reeling: false,
      swung: true,
      standing: false,
      restTime: 0,
    });
    const shownPieces = (fx: EffectsRenderer) =>
      fx.group.getObjectByName('rope')!.children.filter((c) => c.name === 'rope-piece' && c.visible);
    /** Both ends of a stretched unit-height cylinder. */
    const ends = (piece: THREE.Object3D) =>
      [-0.5, 0.5].map((y) => {
        piece.updateMatrix();
        return new THREE.Vector3(0, y, 0).applyMatrix4(piece.matrix);
      });
    const expectAt = (v: THREE.Vector3, p: { x: number; y: number; z: number }) => {
      expect(v.x).toBeCloseTo(p.x, 4);
      expect(v.y).toBeCloseTo(p.y, 4);
      expect(v.z).toBeCloseTo(p.z, 4);
    };

    it('draws one piece per rope segment, ending at the ball, and hides them when it lets go', () => {
      const { engine, active, fx } = ropeEngine();
      const rope = fx.group.getObjectByName('rope')!;
      fx.syncEntities(engine, 0, false, null);
      expect(rope.visible).toBe(false);

      const pivots = [{ x: 40, y: 32, z: 40 }, { x: 45, y: 27, z: 40 }];
      engine.activeTool = ropeTool(pivots);
      fx.syncEntities(engine, 0.1, false, null);
      expect(rope.visible).toBe(true);
      const two = shownPieces(fx);
      expect(two).toHaveLength(2);
      expectAt(ends(two[0])[0], pivots[0]);
      expectAt(ends(two[0])[1], pivots[1]);
      expectAt(ends(two[1])[0], pivots[1]);
      expectAt(ends(two[1])[1], active.pos);
      expectAt(rope.getObjectByName('rope-knob')!.position.clone(), pivots[0]);

      // Drawn in the first-person view too, but it starts ahead of the eye instead of in it.
      fx.syncEntities(engine, 0.2, true, null);
      expect(rope.visible).toBe(true);
      expectAt(ends(shownPieces(fx)[1])[0], pivots[1]);
      expect(ends(shownPieces(fx)[1])[1].distanceTo(new THREE.Vector3(active.pos.x, active.pos.y, active.pos.z))).toBeCloseTo(1.5, 4);

      // The longest rope uses the whole pool; a shorter one hides the rest.
      engine.activeTool = ropeTool(Array.from({ length: 16 }, (_, i) => ({ x: 40 + i, y: 32, z: 40 })));
      fx.syncEntities(engine, 0.3, false, null);
      expect(shownPieces(fx)).toHaveLength(16);

      // A segment of no length is not drawn and makes no NaN.
      engine.activeTool = ropeTool([{ x: 40, y: 32, z: 40 }, { ...active.pos }]);
      fx.syncEntities(engine, 0.4, false, null);
      expect(shownPieces(fx)).toHaveLength(1);
      for (const piece of rope.children) {
        for (const n of [...piece.position.toArray(), ...piece.quaternion.toArray(), ...piece.scale.toArray()]) {
          expect(Number.isFinite(n)).toBe(true);
        }
      }

      engine.activeTool = null;
      fx.syncEntities(engine, 0.5, false, null);
      expect(rope.visible).toBe(false);

      engine.activeTool = ropeTool(pivots);
      fx.syncEntities(engine, 0.6, false, null);
      fx.clear();
      expect(rope.visible).toBe(false);
      fx.dispose();
    });

    it("the ring shows only on the aiming player's screen, only with the rope selected, a latch left and a block in reach", () => {
      const { engine, active, fx } = ropeEngine();
      const ring = fx.group.getObjectByName('rope-ring')!;
      engine.selectedWeapon = 'rope';
      active.aimYaw = 0;
      active.aimPitch = -Math.PI / 2; // straight down at the grass, whose top is y = 15
      const shown = (fps = false, viewer: number | null = null) => {
        fx.syncEntities(engine, 0, fps, viewer);
        return ring.visible;
      };
      const facing = () => new THREE.Vector3(0, 0, 1).applyQuaternion(ring.quaternion);

      expect(shown()).toBe(true);
      expect(shown(true)).toBe(true);
      expect(ring.position.y).toBeGreaterThan(15);
      expect(ring.position.y).toBeLessThan(15.2);
      expectAt(facing(), { x: 0, y: 1, z: 0 });

      // On a wall it turns to the wall's face.
      for (let y = 15; y <= 30; y++) engine.grid.set(50, y, 40, VoxelMaterial.ROCK);
      active.aimYaw = Math.PI / 2;
      active.aimPitch = 0;
      expect(shown()).toBe(true);
      expect(ring.position.x).toBeLessThan(50);
      expect(ring.position.x).toBeGreaterThan(49.8);
      expectAt(facing(), { x: -1, y: 0, z: 0 });

      active.aimPitch = Math.PI / 2; // nothing overhead
      expect(shown()).toBe(false);
      active.aimPitch = -Math.PI / 2;

      // Still there while hanging: the next latch is being aimed.
      engine.activeTool = ropeTool([{ x: 40, y: 32, z: 40 }]);
      expect(shown()).toBe(true);
      engine.activeTool = null;

      engine.selectedWeapon = 'bazooka';
      expect(shown()).toBe(false);
      engine.selectedWeapon = 'rope';
      engine.ropeLatchesLeft = 0;
      expect(shown()).toBe(false);
      engine.ropeLatchesLeft = 1;
      engine.phase = 'RETREAT';
      expect(shown()).toBe(false);
      engine.phase = 'ACTING';
      const local = vi.spyOn(engine, 'isLocalPlayerControllingTurn').mockReturnValue(false);
      expect(shown()).toBe(false);
      local.mockRestore();
      expect(shown()).toBe(true);
      fx.clear();
      expect(ring.visible).toBe(false);
      fx.dispose();
    });

    it('in Side View the ring faces the viewer, wholly clear of the block face', () => {
      const grid = new VoxelGrid(96, 64, 8, { strip: true });
      for (let x = 0; x < 96; x++) {
        for (let z = 0; z < 8; z++) for (let y = 0; y <= 14; y++) grid.set(x, y, z, VoxelMaterial.ROCK);
      }
      const engine = new MatchEngine(createTestConfig(), grid);
      const active = engine.getActiveUnit()!;
      active.pos = { x: 40, y: 22, z: 4 };
      active.aimYaw = 0;
      active.aimPitch = -Math.PI / 2; // straight down at the rock, whose top is y = 15
      engine.phase = 'ACTING';
      engine.selectedWeapon = 'rope';
      const fx = new EffectsRenderer();
      fx.syncEntities(engine, 0, false, null);
      const ring = fx.group.getObjectByName('rope-ring')!;
      expect(ring.visible).toBe(true);
      expectAt(new THREE.Vector3(0, 0, 1).applyQuaternion(ring.quaternion), { x: 0, y: 0, z: 1 });
      expectAt(ring.position, { x: 40, y: 15 + 0.53, z: 4 });
      fx.dispose();
    });

    it('a ball hidden in fog draws no rope', () => {
      const config = createTestConfig();
      config.fogOfWar = true;
      config.fogVisionRadius = 18;
      const engine = new MatchEngine(config, createFlatGrid(14));
      const fx = new EffectsRenderer();
      engine.getActiveUnit()!.pos = { x: 40, y: 22, z: 40 };
      engine.units[1].pos = { x: 96, y: 16, z: 96 };
      engine.fog.update(engine.units, engine.projectiles, engine.waterLevel, 0);
      engine.activeTool = ropeTool([{ x: 40, y: 32, z: 40 }]);
      const rope = fx.group.getObjectByName('rope')!;

      fx.syncEntities(engine, 0, false, 1);
      expect(rope.visible).toBe(false);
      fx.syncEntities(engine, 0.1, false, 0);
      expect(rope.visible).toBe(true);
      fx.syncEntities(engine, 0.2, false, 1);
      expect(rope.visible).toBe(false);
      fx.dispose();
    });
  });
});
