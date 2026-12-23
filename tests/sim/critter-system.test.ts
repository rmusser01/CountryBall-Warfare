import { describe, it, expect } from 'vitest';
import {
  BABUSHKA_FUSE,
  BABUSHKA_SPEED,
  BISON_COUNT,
  BISON_FUSE,
  BISON_HOP_VY,
  BISON_SPEED,
  BISON_STAGGER,
  CRITTER_ACTION_GRACE,
  CRITTER_CONTACT_RADIUS,
  CRITTER_GRAVITY,
  CRITTER_MINE_TRIGGER_RADIUS,
  CRITTER_OWNER_GRACE,
  CRITTER_RADIUS,
  CRITTER_WALL_COOLDOWN,
  CritterSystem,
  FALCON_CLEARANCE,
  FALCON_FUSE,
  FALCON_PROXIMITY,
  FALCON_SPEED,
  FALCON_TURN_RATE,
  HUSSAR_CEILING_MARGIN,
  HUSSAR_FLIGHT_FUEL,
  HUSSAR_FLIGHT_SPEED,
  HUSSAR_MAX_PITCH,
  RAM_FUSE,
  RAM_HOP_INTERVAL,
  RAM_HOP_VY,
  RAM_SPEED,
  type CritterStepCallbacks,
} from '../../src/sim/game/CritterSystem';
import {
  scaleBallSize,
  FIXED_DT,
  INITIAL_WATER_LEVEL,
  VoxelMaterial,
  type CritterState,
  type MineState,
  type UnitState,
} from '../../src/sim/game/Types';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function makeFlatGrid(floorY = 12, sizeX = 128, sizeY = 64, sizeZ = 128): VoxelGrid {
  const grid = new VoxelGrid(sizeX, sizeY, sizeZ);
  for (let x = 0; x < sizeX; x++) {
    for (let z = 0; z < sizeZ; z++) {
      for (let y = 0; y <= floorY; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.GRASS);
      }
    }
  }
  return grid;
}

function makeUnit(partial: Partial<UnitState> & { id: string; teamIndex: number }): UnitState {
  const pos = partial.pos ?? { x: 40, y: 14.2, z: 40 };
  return {
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos,
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: true,
    sleepTimer: 0,
    fallStartY: pos.y,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: scaleBallSize(1.2),
    capsuleHeight: scaleBallSize(2.4),
    ...partial,
  };
}

function makeMine(partial: Partial<MineState> & { id: string }): MineState {
  return {
    ownerId: 'u0',
    pos: { x: 40, y: 13.5, z: 46 },
    vel: { x: 0, y: 0, z: 0 },
    armed: true,
    armTimer: 0,
    triggered: false,
    fuseTimer: 3,
    grounded: true,
    ...partial,
  };
}

function makeCallbacks() {
  const exploded: CritterState[] = [];
  const drowned: CritterState[] = [];
  const hopped: CritterState[] = [];
  const wingDeployed: CritterState[] = [];
  const spawned: CritterState[] = [];
  const minesTriggered: MineState[] = [];

  const callbacks: CritterStepCallbacks = {
    onExplode: (c) => exploded.push({ ...c, pos: { ...c.pos }, vel: { ...c.vel } }),
    onDrown: (c) => drowned.push({ ...c, pos: { ...c.pos }, vel: { ...c.vel } }),
    onHop: (c) => hopped.push({ ...c, pos: { ...c.pos }, vel: { ...c.vel } }),
    onWingDeploy: (c) => wingDeployed.push({ ...c, pos: { ...c.pos }, vel: { ...c.vel } }),
    onSpawn: (c) => spawned.push({ ...c, pos: { ...c.pos }, vel: { ...c.vel } }),
    onMineTriggered: (m) => minesTriggered.push(m),
  };

  return { exploded, drowned, hopped, wingDeployed, spawned, minesTriggered, callbacks };
}

describe('CritterSystem', () => {
  it('exports all spec constants with exact values', () => {
    expect(CRITTER_RADIUS).toBe(0.85);
    expect(CRITTER_GRAVITY).toBe(30);
    expect(CRITTER_OWNER_GRACE).toBe(0.45);
    expect(CRITTER_ACTION_GRACE).toBe(0.25);
    expect(CRITTER_WALL_COOLDOWN).toBe(0.18);
    expect(RAM_SPEED).toBe(9.0);
    expect(RAM_HOP_VY).toBe(9.5);
    expect(RAM_HOP_INTERVAL).toBe(0.55);
    expect(RAM_FUSE).toBe(8.0);
    expect(HUSSAR_FLIGHT_SPEED).toBe(18.0);
    expect(HUSSAR_FLIGHT_FUEL).toBe(7.0);
    expect(HUSSAR_MAX_PITCH).toBeCloseTo((72 * Math.PI) / 180, 6);
    expect(HUSSAR_CEILING_MARGIN).toBe(10);
    expect(BABUSHKA_SPEED).toBe(4.5);
    expect(BABUSHKA_FUSE).toBe(5.5);
    expect(BISON_COUNT).toBe(3);
    expect(BISON_STAGGER).toBe(0.55);
    expect(BISON_SPEED).toBe(11.5);
    expect(BISON_HOP_VY).toBe(6.5);
    expect(BISON_FUSE).toBe(6.0);
    expect(FALCON_SPEED).toBe(18.0);
    expect(FALCON_CLEARANCE).toBe(8.0);
    expect(FALCON_TURN_RATE).toBe(4.2);
    expect(FALCON_FUSE).toBe(10.0);
    expect(FALCON_PROXIMITY).toBe(1.5);
    expect(CRITTER_CONTACT_RADIUS).toBe(1.65);
    expect(CRITTER_MINE_TRIGGER_RADIUS).toBe(1.4);
  });

  it('spawns 1.4v forward when unobstructed and falls back to owner.pos against a wall', () => {
    const grid = makeFlatGrid(12);
    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 40 } });
    const sys = new CritterSystem();

    // Unobstructed along +Z (yaw = 0)
    const c1 = sys.spawnCritter('ram', owner, grid, 0);
    expect(c1.pos.x).toBeCloseTo(40, 4);
    expect(c1.pos.z).toBeCloseTo(41.4, 4);
    expect(c1.blastRadius).toBe(6.5);
    expect(c1.maxDamage).toBe(75);
    expect(c1.knockbackStrength).toBe(34);
    expect(sys.hasActiveCritters()).toBe(true);
    expect(sys.getCritterById(c1.id)).toBe(c1);
    expect(sys.getFocusPoint()).toEqual(c1.pos);

    // Build wall immediately in front (+X, yaw = PI/2)
    for (let y = 13; y <= 18; y++) {
      grid.set(41, y, 40, VoxelMaterial.ROCK);
    }
    const c2 = sys.spawnCritter('babushka', owner, grid, Math.PI / 2);
    expect(c2.pos.x).toBeCloseTo(owner.pos.x, 4);
    expect(c2.pos.z).toBeCloseTo(owner.pos.z, 4);

    sys.clear();
    expect(sys.hasActiveCritters()).toBe(false);
    expect(sys.getFocusPoint()).toBeNull();
  });

  it('steps up 1-voxel ledges and reverses yaw on steep 2+ voxel walls with 0.18s cooldown', () => {
    const grid = makeFlatGrid(12);
    // 1-voxel step at z = 44..47
    for (let x = 36; x <= 44; x++) {
      for (let z = 44; z <= 52; z++) {
        grid.set(x, 13, z, VoxelMaterial.GRASS);
      }
    }
    // Tall wall (4 voxels high above step) at z = 50
    for (let x = 36; x <= 44; x++) {
      for (let y = 14; y <= 18; y++) {
        grid.set(x, y, 50, VoxelMaterial.ROCK);
      }
    }

    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 40 } });
    const sys = new CritterSystem();
    const { callbacks } = makeCallbacks();
    const bab = sys.spawnCritter('babushka', owner, grid, 0); // +Z

    // Step forward enough to climb the 1-voxel ledge (z = 44 -> 48)
    for (let i = 0; i < 90; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(bab.pos.z).toBeGreaterThan(44.5);
    expect(bab.pos.y).toBeGreaterThanOrEqual(14.0 + CRITTER_RADIUS - 0.1);
    expect(Math.abs(bab.yaw)).toBeLessThan(0.1); // still walking +Z after climbing ledge

    // Keep stepping until it hits the steep wall at z = 50 and bounces back
    let bounced = false;
    for (let i = 0; i < 120; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
      if (Math.abs(Math.abs(bab.yaw) - Math.PI) < 0.05) {
        bounced = true;
        expect(bab.wallBounceCooldown).toBeGreaterThan(0);
        expect(bab.wallBounceCooldown).toBeLessThanOrEqual(CRITTER_WALL_COOLDOWN);
        break;
      }
    }
    expect(bounced).toBe(true);
  });

  it('hopping bison and ram cleanly cross 1-voxel ledges mid-hop while still detonating/reversing on steep walls', () => {
    const grid = makeFlatGrid(12);
    // 1-voxel ledge starting at z = 44 (y = 13, top = 14.0)
    for (let x = 34; x <= 46; x++) {
      for (let z = 44; z <= 54; z++) {
        grid.set(x, 13, z, VoxelMaterial.GRASS);
      }
    }
    // Steep wall starting at z = 52 (3 voxels tall above the ledge: y = 14..16)
    for (let x = 34; x <= 46; x++) {
      for (let y = 14; y <= 16; y++) {
        grid.set(x, y, 52, VoxelMaterial.ROCK);
      }
    }

    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 36 } });

    // 1. Hopping Bison hitting 1-voxel ledge mid-hop (airborne > 0.2v above floor, lower hemisphere clips y=13)
    const bisonSys = new CritterSystem();
    const bisonCb = makeCallbacks();
    const bison = bisonSys.spawnCritter('bison', owner, grid, 0);
    // Position mid-hop right before z = 44 (floor top = 13.0, resting y = 13.85; pos.y = 14.35 is 0.5v airborne)
    bison.pos = { x: 40, y: 14.35, z: 42.9 };
    bison.vel = { x: 0, y: 1.5, z: BISON_SPEED };
    bison.grounded = false;

    let crossedLedgeAirborne = false;
    for (let i = 0; i < 12; i++) {
      bisonSys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, bisonCb.callbacks);
      if (bison.pos.z > 44.2) {
        crossedLedgeAirborne = true;
        break;
      }
    }
    expect(crossedLedgeAirborne).toBe(true);
    expect(bisonCb.exploded).toHaveLength(0); // Must NOT explode on 1-voxel ledge!
    expect(bison.pos.y).toBeGreaterThanOrEqual(14.0 + CRITTER_RADIUS - 0.1);

    // Continue into steep wall at z = 52 -> Bison MUST explode on steep wall
    for (let i = 0; i < 60 && bisonCb.exploded.length === 0; i++) {
      bisonSys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, bisonCb.callbacks);
    }
    expect(bisonCb.exploded.some((c) => c.id === bison.id)).toBe(true);

    // 2. Hopping Ram hitting 1-voxel ledge mid-hop -> must cross without reversing, then reverse on steep wall
    const ramSys = new CritterSystem();
    const ramCb = makeCallbacks();
    const ram = ramSys.spawnCritter('ram', owner, grid, 0);
    ram.pos = { x: 40, y: 14.3, z: 42.9 };
    ram.vel = { x: 0, y: 2.0, z: RAM_SPEED };
    ram.grounded = false;

    let ramCrossedLedge = false;
    for (let i = 0; i < 18; i++) {
      ramSys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, ramCb.callbacks);
      if (ram.pos.z > 44.5) {
        ramCrossedLedge = true;
        break;
      }
    }
    expect(ramCrossedLedge).toBe(true);
    expect(Math.abs(ram.yaw)).toBeLessThan(0.05); // Did NOT reverse off 1-voxel ledge!

    // Continue into steep wall at z = 52 -> Ram MUST reverse heading
    let ramBounced = false;
    for (let i = 0; i < 90; i++) {
      ramSys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, ramCb.callbacks);
      if (Math.abs(Math.abs(ram.yaw) - Math.PI) < 0.05) {
        ramBounced = true;
        break;
      }
    }
    expect(ramBounced).toBe(true);
  });

  it('Woolly Ram hops periodically, respects 0.25s arming grace on remote detonation, and explodes on 8s fuse', () => {
    const grid = makeFlatGrid(12);
    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 30, y: 14.2, z: 30 } });
    const sys = new CritterSystem();
    const { exploded, hopped, callbacks } = makeCallbacks();

    const ram = sys.spawnCritter('ram', owner, grid, 0);

    // Immediate firePressed before 0.25s arming grace is ignored
    expect(sys.applyControlInput(ram.id, 0, 0, true, callbacks)).toBe(false);
    expect(exploded).toHaveLength(0);

    // Advance 0.15s (< 0.25s): still ignored
    for (let i = 0; i < 9; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(sys.applyControlInput(ram.id, 0, 0, true, callbacks)).toBe(false);

    // Advance past 0.8s so it hops at least once and clears 0.25s arming grace
    for (let i = 0; i < 50; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(hopped.length).toBeGreaterThanOrEqual(1);

    // Now remote detonate succeeds
    expect(sys.applyControlInput(ram.id, 0, 0, true, callbacks)).toBe(true);
    expect(exploded).toHaveLength(1);
    expect(exploded[0].id).toBe(ram.id);
    expect(sys.getCritterById(ram.id)).toBeNull();

    // Test 8s fuse auto-detonation on a second Ram
    const ram2 = sys.spawnCritter('ram', owner, grid, 0);
    for (let i = 0; i < Math.ceil((RAM_FUSE + 0.2) / FIXED_DT); i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(exploded).toHaveLength(2);
    expect(exploded[1].id).toBe(ram2.id);
  });

  it('Winged Hussar deploys wings after 0.25s grace, steers in 3D, clamps ceiling, respects 0.25s flight arming grace, and detonates on terrain/fuel', () => {
    const grid = makeFlatGrid(12);
    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 40 } });
    const sys = new CritterSystem();
    const { exploded, wingDeployed, callbacks } = makeCallbacks();

    const hussar = sys.spawnCritter('hussar', owner, grid, 0);

    // Before 0.25s grace, firePressed cannot deploy wings
    expect(sys.applyControlInput(hussar.id, 0, 0, true, callbacks)).toBe(false);
    expect(hussar.flying).toBe(false);
    expect(wingDeployed).toHaveLength(0);

    // Advance 0.30s
    for (let i = 0; i < 18; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }

    // Deploy wings!
    expect(sys.applyControlInput(hussar.id, 0, 0, true, callbacks)).toBe(false);
    expect(hussar.flying).toBe(true);
    expect(hussar.flightAge).toBe(0);
    expect(hussar.fuse).toBeCloseTo(HUSSAR_FLIGHT_FUEL, 5);
    expect(hussar.pitch).toBeCloseTo(0.25, 5);
    expect(wingDeployed).toHaveLength(1);

    // Immediate firePressed while flightAge < 0.25s is ignored
    expect(sys.applyControlInput(hussar.id, 0.2, 2.0, true, callbacks)).toBe(false);
    expect(exploded).toHaveLength(0);
    // Pitch clamped to +HUSSAR_MAX_PITCH
    expect(hussar.pitch).toBeCloseTo(HUSSAR_MAX_PITCH, 5);

    // Fly straight up toward ceiling to verify soft ceiling clamp (grid.sizeY + 10)
    hussar.pos.y = grid.sizeY + HUSSAR_CEILING_MARGIN - 0.5;
    for (let i = 0; i < 4; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(hussar.pos.y).toBeLessThanOrEqual(grid.sizeY + HUSSAR_CEILING_MARGIN);
    expect(hussar.pitch).toBeLessThanOrEqual(0);

    // Advance past 0.25s flightAge and verify remote detonation works
    for (let i = 0; i < 15; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(sys.applyControlInput(hussar.id, 0, 0, true, callbacks)).toBe(true);
    expect(exploded).toHaveLength(1);
    expect(exploded[0].id).toBe(hussar.id);

    // Test flying terrain impact detonation
    const hussar2 = sys.spawnCritter('hussar', owner, grid, 0);
    hussar2.age = 0.5;
    sys.applyControlInput(hussar2.id, 0, 0, true, callbacks);
    // Point sharply downward into floor
    sys.applyControlInput(hussar2.id, 0, -2.0, false, callbacks);
    expect(hussar2.pitch).toBeCloseTo(-HUSSAR_MAX_PITCH, 5);
    for (let i = 0; i < 60; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(exploded).toHaveLength(2);
    expect(exploded[1].id).toBe(hussar2.id);

    // Test flying unit impact (swept raycastUnits) and fuel expiry detonation
    const enemy = makeUnit({ id: 'e0', teamIndex: 1, pos: { x: 40, y: 26, z: 46 } });
    const hussar3 = sys.spawnCritter('hussar', owner, grid, 0);
    hussar3.flying = true;
    hussar3.pitch = 0;
    hussar3.pos = { x: 40, y: 26, z: 42 };
    for (let i = 0; i < 30 && exploded.length < 3; i++) {
      sys.step(FIXED_DT, grid, [owner, enemy], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(exploded).toHaveLength(3);
    expect(exploded[2].id).toBe(hussar3.id);

    // Fuel expiry while cruising cleanly in open air
    const hussar4 = sys.spawnCritter('hussar', owner, grid, 0);
    hussar4.flying = true;
    hussar4.pitch = 0;
    hussar4.pos = { x: 64, y: 36, z: 64 };
    hussar4.fuse = 0.2;
    for (let i = 0; i < 20; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(exploded).toHaveLength(4);
    expect(exploded[3].id).toBe(hussar4.id);
  });

  it('Babushka detonates on enemy contact while respecting 0.45s owner grace, and triggers armed mines', () => {
    const grid = makeFlatGrid(12);
    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 40 } });
    const enemy = makeUnit({ id: 'e0', teamIndex: 1, pos: { x: 40, y: 14.2, z: 45 } });
    const mine = makeMine({ id: 'm1', pos: { x: 40, y: 13.5, z: 42.8 }, armed: true, triggered: false });
    const unarmedMine = makeMine({ id: 'm2', pos: { x: 40, y: 13.5, z: 42.5 }, armed: false, triggered: false });

    const sys = new CritterSystem();
    const { exploded, minesTriggered, callbacks } = makeCallbacks();

    // Place owner right next to spawn (fallback into owner.pos by blocking? Or direct close proximity)
    const bab = sys.spawnCritter('babushka', owner, grid, 0);
    // Force bab right next to owner while age < 0.45 -> must NOT detonate on owner
    bab.pos = { x: owner.pos.x, y: 13.85, z: owner.pos.z + 0.5 };
    for (let i = 0; i < 10; i++) {
      sys.step(FIXED_DT, grid, [owner, enemy], [mine, unarmedMine], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(exploded).toHaveLength(0);

    // Continue walking toward mine and enemy -> triggers armed mine (not unarmed), then detonates on enemy
    for (let i = 0; i < 120; i++) {
      sys.step(FIXED_DT, grid, [owner, enemy], [mine, unarmedMine], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(mine.triggered).toBe(true);
    expect(unarmedMine.triggered).toBe(false);
    expect(minesTriggered.map((m) => m.id)).toEqual(['m1']);
    expect(exploded).toHaveLength(1);
    expect(exploded[0].id).toBe(bab.id);
  });

  it('Bison Stampede staggers 3 bison, detonates on steep walls, and cancels remaining spawns if owner dies', () => {
    const grid = makeFlatGrid(12);
    // Build a steep wall at z = 48
    for (let x = 34; x <= 46; x++) {
      for (let y = 13; y <= 20; y++) {
        grid.set(x, y, 48, VoxelMaterial.ROCK);
      }
    }

    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 40 } });
    const sys = new CritterSystem();
    const { exploded, spawned, callbacks } = makeCallbacks();

    const first = sys.spawnCritter('bison', owner, grid, 0);
    expect(sys.critters).toHaveLength(1);
    expect(first.kind).toBe('bison');

    // Step 0.65s -> Bison #2 spawns, Bison #1 likely hits wall and explodes
    for (let i = 0; i < Math.ceil(0.65 / FIXED_DT); i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(spawned).toHaveLength(1);
    expect(exploded.length).toBeGreaterThanOrEqual(1); // Bison #1 smashed into wall!
    expect(sys.hasActiveCritters()).toBe(true); // Pending #3 or active #2

    // Kill owner before Bison #3's 1.10s delay -> #3 must NOT spawn!
    owner.alive = false;
    for (let i = 0; i < Math.ceil(1.5 / FIXED_DT); i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(spawned).toHaveLength(1); // Only #2 spawned; #3 was cancelled!
    expect(exploded).toHaveLength(2); // #1 and #2 hit the wall
    expect(sys.hasActiveCritters()).toBe(false);
  });

  it('Bison Stampede spawns all 3 bison cleanly when owner stays alive', () => {
    const grid = makeFlatGrid(12);
    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 30 } });
    const sys = new CritterSystem();
    const { spawned, callbacks } = makeCallbacks();

    sys.spawnCritter('bison', owner, grid, 0);
    for (let i = 0; i < Math.ceil(1.25 / FIXED_DT); i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(spawned).toHaveLength(2);
    expect(sys.critters).toHaveLength(3);
  });

  it('Carrier Falcon climbs over a tall cliff ridge and dives onto the locked target', () => {
    const grid = makeFlatGrid(12);
    // Build a tall cliff ridge (y = 0..26) between owner (z = 25) and target (z = 70)
    for (let x = 20; x <= 60; x++) {
      for (let z = 44; z <= 50; z++) {
        for (let y = 13; y <= 26; y++) {
          grid.set(x, y, z, VoxelMaterial.ROCK);
        }
      }
    }

    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 14.2, z: 25 } });
    const targetPos = { x: 40, y: 13.5, z: 70 };
    const sys = new CritterSystem();
    const { exploded, drowned, callbacks } = makeCallbacks();

    const falcon = sys.spawnCritter('falcon', owner, grid, 0, targetPos);
    expect(falcon.flying).toBe(true);
    expect(falcon.falconPhase).toBe('climb');
    expect(falcon.pitch).toBeCloseTo((60 * Math.PI) / 180, 5);
    expect(falcon.targetPos).toEqual(targetPos);

    let sawCruise = false;
    let sawDive = false;
    let maxY = falcon.pos.y;

    for (let i = 0; i < Math.ceil(FALCON_FUSE / FIXED_DT) && exploded.length === 0; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
      if (falcon.falconPhase === 'cruise') sawCruise = true;
      if (falcon.falconPhase === 'dive') sawDive = true;
      if (falcon.pos.y > maxY) maxY = falcon.pos.y;
    }

    expect(sawCruise).toBe(true);
    expect(sawDive).toBe(true);
    expect(maxY).toBeGreaterThan(26 + 4); // Cleared the y=26 cliff ridge!
    expect(drowned).toHaveLength(0);
    expect(exploded).toHaveLength(1);
    const hitDist = Math.hypot(
      exploded[0].pos.x - targetPos.x,
      exploded[0].pos.y - targetPos.y,
      exploded[0].pos.z - targetPos.z,
    );
    expect(hitDist).toBeLessThan(3.0);
  });

  it('drowns ground and flying critters cleanly in water or out-of-board without exploding', () => {
    const grid = new VoxelGrid(128, 64, 128);
    // Tiny island at z = 38..42, open water past z = 43
    for (let x = 36; x <= 44; x++) {
      for (let z = 36; z <= 42; z++) {
        for (let y = 0; y <= 10; y++) {
          grid.set(x, y, z, VoxelMaterial.GRASS);
        }
      }
    }

    const owner = makeUnit({ id: 'u0', teamIndex: 0, pos: { x: 40, y: 12.2, z: 40 } });
    const sys = new CritterSystem();
    const { exploded, drowned, callbacks } = makeCallbacks();

    const ram = sys.spawnCritter('ram', owner, grid, 0); // walks off cliff into water
    for (let i = 0; i < 180; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(drowned).toHaveLength(1);
    expect(drowned[0].id).toBe(ram.id);
    expect(exploded).toHaveLength(0);

    // Flying Hussar steered horizontally out of board drowns cleanly
    const hussar = sys.spawnCritter('hussar', owner, grid, 0);
    hussar.flying = true;
    hussar.pitch = 0;
    hussar.pos = { x: 40, y: 25, z: grid.sizeZ + 5.5 };
    for (let i = 0; i < 10; i++) {
      sys.step(FIXED_DT, grid, [owner], [], INITIAL_WATER_LEVEL, callbacks);
    }
    expect(drowned).toHaveLength(2);
    expect(drowned[1].id).toBe(hussar.id);
    expect(exploded).toHaveLength(0);
  });
});
