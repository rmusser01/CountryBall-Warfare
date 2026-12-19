import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as THREE from 'three';
import {
  EffectsRenderer,
  emberLook,
  FIRE_SMOLDER_SECONDS,
  gasCloudOpacityScale,
  MAX_FIRE_SMOKE_PUFFS,
} from '../../src/render/EffectsRenderer';
import { MatchEngine } from '../../src/sim/game/MatchEngine';
import {
  GRID_X,
  GRID_Z,
  VoxelMaterial,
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
    preset: 'fortress_mesa',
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
    expect(cloud.scale.y / cloud.scale.x).toBeCloseTo(GAS_CLOUD_VERTICAL_SCALE, 3);
    // World-space shell edge is exactly the damage ellipsoid, whatever the pulse is
    expect(cloud.scale.x).not.toBeCloseTo(5.5, 2);
    const shellMesh = cloud.children.find((c) => c.name === 'gas-cloud-shell') as THREE.Mesh;
    expect(cloud.scale.x * shellMesh.scale.x).toBeCloseTo(5.5, 3);
    expect(cloud.scale.y * shellMesh.scale.y).toBeCloseTo(5.5 * GAS_CLOUD_VERTICAL_SCALE, 3);
    expect(cloud.scale.z * shellMesh.scale.z).toBeCloseTo(5.5, 3);
    // Visible from inside the cloud
    expect((shellMesh.material as THREE.Material).side).toBe(THREE.BackSide);
    const inner = (cloud.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    expect(inner.opacity).toBeCloseTo(0.36 * 0.6);
    const shells = cloud.children.filter((c) => c.name === 'gas-cloud-shell');
    expect(shells.length).toBe(1);
    expect(shells[0].position.length()).toBe(0);
    // no lobe pokes outside the damage ellipsoid
    for (const c of cloud.children) {
      if (c.name === 'gas-cloud-shell') continue;
      expect(c.position.length() + c.scale.x).toBeLessThanOrEqual(1.0001);
    }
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

    const visibleEmbersFog = hazardGroup.children.filter(
      (c) => c.name.startsWith('fire-ember-') && c.visible,
    );
    const visibleCloudsFog = hazardGroup.children.filter(
      (c) => c.name.startsWith('gas-cloud-') && c.visible,
    );
    expect(visibleEmbersFog.length).toBe(1);
    expect(visibleCloudsFog.length).toBe(1);

    // Sync with viewerTeam = null (no fog gating -> both visible)
    fx.syncEntities(engine, 1.2, false, null);
    const visibleEmbersAll = hazardGroup.children.filter(
      (c) => c.name.startsWith('fire-ember-') && c.visible,
    );
    const visibleCloudsAll = hazardGroup.children.filter(
      (c) => c.name.startsWith('gas-cloud-') && c.visible,
    );
    expect(visibleEmbersAll.length).toBe(2);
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
    expect(vfxGroup.getObjectByName('fire-shatter-flash')).toBeDefined();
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

  it('emberLook burns, then smolders out in the last second', () => {
    expect(FIRE_SMOLDER_SECONDS).toBe(1.0);
    for (let t = 0; t <= 10; t += 0.37) {
      const burning = emberLook(4, t, 0);
      expect(burning.smoldering).toBe(false);
      expect(burning.flameScale).toBeGreaterThan(0.3);
      const smolder = emberLook(0.5, t, 0);
      expect(smolder.smoldering).toBe(true);
      expect(smolder.flameScale).toBeLessThan(burning.flameScale);
      expect(emberLook(0, t, 0).flameScale).toBe(0);
      for (const life of [6.35, 4, 1, 0.5, 0.01, 0]) {
        const look = emberLook(life, t, 3);
        expect(Number.isFinite(look.flameScale)).toBe(true);
        expect(Number.isFinite(look.glowOpacity)).toBe(true);
      }
    }
  });

  it('each pooled ember draws 3 flame layers and a ground glow', () => {
    const engine = new MatchEngine(createTestConfig(), createFlatGrid(14));
    const fx = new EffectsRenderer();
    pushEmber(engine, 'e0', { x: 40, y: 15.1, z: 40 });
    fx.syncEntities(engine, 1, false, null);
    const hazards = fx.group.getObjectByName('hazards') as THREE.Group;
    const ember = hazards.getObjectByName('fire-ember-0') as THREE.Group;
    expect(ember).toBeInstanceOf(THREE.Group);
    expect(ember.visible).toBe(true);
    expect(ember.children.filter((c) => c.name === 'fire-flame-layer').length).toBe(3);
    expect(ember.children.filter((c) => c.name === 'fire-ground-glow').length).toBe(1);
    fx.dispose();
  });

  it('the ground glow is only shown under grounded embers', () => {
    const engine = new MatchEngine(createTestConfig(), createFlatGrid(14));
    const fx = new EffectsRenderer();
    pushEmber(engine, 'e0', { x: 40, y: 20, z: 40 });
    pushEmber(engine, 'e1', { x: 44, y: 15.1, z: 40 });
    (engine.fireEmbers[0] as { grounded: boolean }).grounded = false;
    fx.syncEntities(engine, 1, false, null);
    const hazards = fx.group.getObjectByName('hazards') as THREE.Group;
    const glowOf = (n: string) =>
      (hazards.getObjectByName(n) as THREE.Group).children.find(
        (c) => c.name === 'fire-ground-glow',
      )!;
    expect(glowOf('fire-ember-0').visible).toBe(false);
    expect(glowOf('fire-ember-1').visible).toBe(true);
    fx.dispose();
  });

  it('fire shatter throws a fireball, 10–16 droplets, a smoke plume and a ring, then cleans up', () => {
    const fx = new EffectsRenderer();
    const vfxGroup = fx.group.getObjectByName('transient-vfx') as THREE.Group;
    const named = (name: string) => vfxGroup.children.filter((c) => c.name === name).length;

    fx.handleEvents([{ type: 'FIRE_SHATTER', pos: { x: 50, y: 16, z: 50 }, count: 6 }]);
    expect(named('fire-shatter-flash')).toBe(1);
    expect(named('fire-shatter-droplet')).toBe(10);
    expect(named('fire-shatter-smoke')).toBe(3);
    expect(named('fire-shatter-ring')).toBe(1);

    fx.handleEvents([{ type: 'FIRE_SHATTER', pos: { x: 60, y: 16, z: 50 }, count: 30 }]);
    expect(named('fire-shatter-droplet')).toBe(26);

    for (let i = 0; i < 40; i++) fx.update(0.1);
    expect(vfxGroup.children.length).toBe(0);
    fx.dispose();
  });

  it('fire smoke stays under the cap and never comes from fog-hidden fire', () => {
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
      const fx = new EffectsRenderer();
      const vfxGroup = fx.group.getObjectByName('transient-vfx') as THREE.Group;
      const seen = new Set<THREE.Object3D>();
      const sources = new Set<number>();
      let maxLive = 0;
      let time = 1;
      for (let frame = 0; frame < 120; frame++) {
        fx.update(opts.paused ? 0 : 1 / 60);
        time += 1 / 60;
        fx.syncEntities(engine, time, false, opts.fogged ? 0 : null);
        const puffs = vfxGroup.children.filter((c) => c.name === 'fire-smoke-puff');
        maxLive = Math.max(maxLive, puffs.length);
        for (const puff of puffs) {
          if (seen.has(puff)) continue;
          seen.add(puff);
          sources.add(Math.round((puff.position.x - 30) / 2));
        }
      }
      fx.dispose();
      return { maxLive, spawned: seen.size, sources: sources.size };
    };

    const live = run({});
    expect(live.maxLive).toBeGreaterThan(0);
    expect(live.maxLive).toBeLessThanOrEqual(MAX_FIRE_SMOKE_PUFFS);
    expect(live.sources).toBeGreaterThan(10);

    expect(run({ paused: true }).spawned).toBe(0);
    expect(run({ fogged: true }).spawned).toBe(0);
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
      activeTeamIndex: engine.activeTeamIndex,
      activeUnitId: engine.activeUnitId,
      turnTimer: engine.turnTimer,
      retreatTimer: engine.retreatTimer,
      selectedWeapon: engine.selectedWeapon,
      fuseSeconds: engine.fuseSeconds,
      isCharging: engine.isCharging,
      chargeRatio: engine.chargeRatio,
      shotgunShotsLeft: engine.shotgunShotsLeft,
      activeTool: engine.activeTool,
      jetpackUsedThisTurn: engine.jetpackUsedThisTurn,
      bridgeUsedThisTurn: engine.bridgeUsedThisTurn,
      parachuteUsedThisTurn: engine.parachuteUsedThisTurn,
      parachuteArmed: engine.parachuteArmed,
      lowGravityActive: engine.lowGravityActive,
      lowGravityUsedThisTurn: engine.lowGravityUsedThisTurn,
      damageMultiplier: engine.damageMultiplier,
      doubleDamageUsedThisTurn: engine.doubleDamageUsedThisTurn,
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
      validateTeleportTarget: (hp, hn, vt) => engine.validateTeleportTarget(hp, hn, vt),
      getLocalTeamIndex: () => 1,
      isLocalPlayerControllingTurn: () => false,
    };

    fx.syncEntities(remoteView, 0.6, false, null);
    const aimGroup = fx.group.getObjectByName('aim-indicator') as THREE.Group;
    expect(aimGroup.visible).toBe(false);

    fx.dispose();
  });
});
