import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, it, expect } from 'vitest';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';
import {
  scaleBallSize,
  FIXED_DT,
  GRID_X,
  GRID_Z,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type ProjectileState,
  type UnitState,
} from '../../src/sim/game/Types';
import {
  distanceToUnitCapsule,
  raycastUnits,
  raycastVoxels,
} from '../../src/sim/physics/VoxelRaycast';
import {
  BOARD_OUT_MARGIN,
  GRAVITY,
  JUMP_SPEED,
  MOVE_SPEED,
  isOutOfBoard,
  stepFallingObject,
  stepProjectile,
  stepUnitMovement,
} from '../../src/sim/physics/PhysicsStepper';
import { applyExplosion, getExplosionDamageRadius } from '../../src/sim/physics/Explosion';

function makeUnit(overrides: Partial<UnitState> = {}): UnitState {
  const pos = overrides.pos ?? { x: 40.5, y: 11.2, z: 40.5 };
  return {
    id: 'u1',
    teamIndex: 0,
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 100,
    alive: true,
    poisoned: false,
    frozen: false,
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    aimYaw: 0,
    aimPitch: 0,
    grounded: true,
    settled: false,
    sleepTimer: 0,
    fallStartY: pos.y,
    eyeState: 'idle',
    hurtTimer: 0,
    capsuleRadius: scaleBallSize(1.2),
    capsuleHeight: scaleBallSize(2.4),
    ...overrides,
  };
}

function makeProjectile(overrides: Partial<ProjectileState> = {}): ProjectileState {
  return {
    id: 'p1',
    weaponId: 'bazooka',
    ownerId: 'u1',
    pos: { x: 30.5, y: 15.5, z: 40.5 },
    vel: { x: 20, y: 0, z: 0 },
    fuse: 5,
    age: 0.2,
    bounces: false,
    bounceRestitution: 0.55,
    windFactor: 0,
    blastRadius: 4.5,
    maxDamage: 45,
    knockbackStrength: 24,
    ...overrides,
  };
}

function fillFlatFloor(grid: VoxelGrid, minX: number, maxX: number, minZ: number, maxZ: number, topY: number): void {
  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      for (let y = 0; y <= topY; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : VoxelMaterial.ROCK);
      }
    }
  }
}

describe('VoxelRaycast', () => {
  it('hits a 1-voxel-thick wall without tunneling and returns exact voxel and face normal', () => {
    const grid = new VoxelGrid();
    // 1-voxel-thick wall at x = 50, y = 10..20, z = 35..45
    for (let y = 10; y <= 20; y++) {
      for (let z = 35; z <= 45; z++) {
        grid.set(50, y, z, VoxelMaterial.ROCK);
      }
    }

    const hitPosX = raycastVoxels(grid, { x: 40.5, y: 15.5, z: 40.5 }, { x: 1, y: 0, z: 0 }, 30);
    expect(hitPosX.hit).toBe(true);
    expect(hitPosX.voxel).toEqual({ x: 50, y: 15, z: 40 });
    expect(hitPosX.normal).toEqual({ x: -1, y: 0, z: 0 });
    expect(hitPosX.distance).toBeCloseTo(9.5, 5);
    expect(hitPosX.point.x).toBeCloseTo(50, 5);

    // Hit from the opposite (-X) direction
    const hitNegX = raycastVoxels(grid, { x: 60.5, y: 15.5, z: 40.5 }, { x: -1, y: 0, z: 0 }, 30);
    expect(hitNegX.hit).toBe(true);
    expect(hitNegX.voxel).toEqual({ x: 50, y: 15, z: 40 });
    expect(hitNegX.normal).toEqual({ x: 1, y: 0, z: 0 });
    expect(hitNegX.distance).toBeCloseTo(9.5, 5);

    // Diagonal ray through 1-voxel wall
    const hitDiag = raycastVoxels(grid, { x: 45.5, y: 15.5, z: 36.5 }, { x: 5, y: 0, z: 4 }, 30);
    expect(hitDiag.hit).toBe(true);
    expect(hitDiag.voxel.x).toBe(50);
    expect(hitDiag.normal).toEqual({ x: -1, y: 0, z: 0 });
  });

  it('handles starting inside solid voxel, zero direction, and maxDist miss', () => {
    const grid = new VoxelGrid();
    grid.set(20, 10, 20, VoxelMaterial.DIRT);

    const inside = raycastVoxels(grid, { x: 20.5, y: 10.5, z: 20.5 }, { x: 1, y: 0, z: 0 }, 10);
    expect(inside.hit).toBe(true);
    expect(inside.distance).toBe(0);
    expect(inside.voxel).toEqual({ x: 20, y: 10, z: 20 });

    const zeroDir = raycastVoxels(grid, { x: 10.5, y: 10.5, z: 10.5 }, { x: 0, y: 0, z: 0 }, 10);
    expect(zeroDir.hit).toBe(false);

    const shortRay = raycastVoxels(grid, { x: 10.5, y: 10.5, z: 20.5 }, { x: 1, y: 0, z: 0 }, 5);
    expect(shortRay.hit).toBe(false);
  });

  it('computes distanceToUnitCapsule and raycastUnits accurately including tall and squat shapes', () => {
    // Feet at y = 10 for every shape
    const y = 10 + UNIT_COLLISION_RADIUS;
    const normal = makeUnit({ id: 'poland', pos: { x: 20, y, z: 20 }, capsuleRadius: 1.2, capsuleHeight: 2.4 });
    const tall = makeUnit({ id: 'reichtangle', pos: { x: 30, y, z: 20 }, capsuleRadius: 1.2, capsuleHeight: 3.2 });
    const squat = makeUnit({ id: 'kazakhstan', pos: { x: 40, y, z: 20 }, capsuleRadius: 1.5, capsuleHeight: 2.0 });
    const dead = makeUnit({ id: 'dead', pos: { x: 15, y, z: 20 }, alive: false });

    // Inside capsule -> 0
    expect(distanceToUnitCapsule({ x: 20, y: 11.2, z: 20 }, normal)).toBe(0);
    // 2 voxels horizontally from surface (center at 20, radius 1.2 -> point at 23.2)
    expect(distanceToUnitCapsule({ x: 23.2, y: 11.2, z: 20 }, normal)).toBeCloseTo(2.0, 5);
    // Near top of Reichtangle (footY = 10.0, top = 13.2)
    expect(distanceToUnitCapsule({ x: 30, y: 13.0, z: 20 }, tall)).toBe(0);
    // Squat Kazakhstan center is finite and clamped >= 0
    expect(distanceToUnitCapsule({ x: 40, y: 11.0, z: 20 }, squat)).toBe(0);
    expect(distanceToUnitCapsule({ x: 43.5, y: 11.0, z: 20 }, squat)).toBeCloseTo(2.0, 5);

    // Ray hits closest alive unit, skipping dead unit at x=15
    const hit1 = raycastUnits([dead, tall, normal], { x: 10, y: 11.2, z: 20 }, { x: 1, y: 0, z: 0 }, 50);
    expect(hit1).not.toBeNull();
    expect(hit1!.unit.id).toBe('poland');
    expect(hit1!.distance).toBeCloseTo(8.8, 4);

    // Ignore poland -> hits tall Reichtangle at upper torso y=12.6
    const hit2 = raycastUnits([normal, tall], { x: 10, y: 12.6, z: 20 }, { x: 1, y: 0, z: 0 }, 50, 'poland');
    expect(hit2).not.toBeNull();
    expect(hit2!.unit.id).toBe('reichtangle');
  });
});

describe('PhysicsStepper', () => {
  it('exports exact physics constants and detects out-of-board positions', () => {
    expect(GRAVITY).toBe(32);
    expect(MOVE_SPEED).toBe(9.5);
    expect(JUMP_SPEED).toBe(13.5);
    expect(BOARD_OUT_MARGIN).toBe(12);

    expect(isOutOfBoard({ x: 64, y: 80, z: 64 })).toBe(false); // high sky is in-bounds
    expect(isOutOfBoard({ x: -13, y: 20, z: 64 })).toBe(true);
    expect(isOutOfBoard({ x: GRID_X + 13, y: 20, z: 64 })).toBe(true);
    expect(isOutOfBoard({ x: 64, y: 20, z: GRID_Z + 13 })).toBe(true);
    expect(isOutOfBoard({ x: 64, y: -13, z: 64 })).toBe(true);
  });

  it('auto-climbs a 1-voxel step smoothly and blocks a 2-voxel wall', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 20, 60, 35, 45, 9);
    // 1-voxel step at x = 44..49, y = 10
    for (let x = 44; x <= 49; x++) {
      for (let z = 35; z <= 45; z++) {
        grid.set(x, 10, z, VoxelMaterial.GRASS);
      }
    }
    // 2-voxel wall at x = 50, y = 11..12 (on top of step y = 10)
    for (let y = 10; y <= 12; y++) {
      for (let z = 35; z <= 45; z++) {
        grid.set(50, y, z, VoxelMaterial.ROCK);
      }
    }

    const unit = makeUnit({ pos: { x: 40.5, y: 10 + UNIT_COLLISION_RADIUS, z: 40.5 } });

    // Walk +X across the 1-voxel step
    for (let i = 0; i < 60; i++) {
      stepUnitMovement(grid, unit, { x: 1, z: 0 }, false, 4, FIXED_DT);
    }

    expect(unit.pos.x).toBeGreaterThan(45.0);
    expect(unit.pos.y).toBeCloseTo(11 + UNIT_COLLISION_RADIUS, 1);
    expect(unit.grounded).toBe(true);

    // Keep walking +X into the 2-voxel wall at x = 50; must NOT climb over x = 50
    for (let i = 0; i < 60; i++) {
      stepUnitMovement(grid, unit, { x: 1, z: 0 }, false, 4, FIXED_DT);
    }

    expect(unit.pos.x).toBeLessThan(50 - UNIT_COLLISION_RADIUS + 0.15);
    expect(unit.pos.y).toBeCloseTo(11 + UNIT_COLLISION_RADIUS, 1);
  });

  it('settles stationary grounded units after 0.25s and wakes them when floor is carved', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 35, 45, 35, 45, 9);
    const unit = makeUnit({ pos: { x: 40.5, y: 10 + UNIT_COLLISION_RADIUS, z: 40.5 } });

    // Run 0.35s (> 0.25s) with no input
    for (let i = 0; i < 22; i++) {
      stepUnitMovement(grid, unit, { x: 0, z: 0 }, false, 2, FIXED_DT);
    }
    expect(unit.settled).toBe(true);
    expect(unit.grounded).toBe(true);

    // Carve floor right underneath unit
    grid.carveCrater({ x: 40.5, y: 9.5, z: 40.5 }, 3.5);

    stepUnitMovement(grid, unit, { x: 0, z: 0 }, false, 2, FIXED_DT);
    expect(unit.grounded).toBe(false);
    expect(unit.settled).toBe(false);
    expect(unit.vel.y).toBeLessThan(0);
  });

  it('applies fall damage for drops > 14 voxels and kills units drowning below waterLevel', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 30, 50, 35, 45, 9);

    // Drop from feet y = 29 onto floor top y = 10 => fallDist = 19.0
    // Expected damage: min(35, floor((19 - 14) * 2.5)) = floor(12.5) = 12
    const dropper = makeUnit({
      pos: { x: 40.5, y: 29 + UNIT_COLLISION_RADIUS, z: 40.5 },
      grounded: false,
      fallStartY: 29 + UNIT_COLLISION_RADIUS,
    });

    let totalFallDamage = 0;
    let recordedFallDist = 0;
    for (let i = 0; i < 120; i++) {
      const res = stepUnitMovement(grid, dropper, { x: 0, z: 0 }, false, 4, FIXED_DT);
      if (res.fallDamage > 0) {
        totalFallDamage += res.fallDamage;
        recordedFallDist = res.landedFallDist;
      }
    }

    expect(recordedFallDist).toBeCloseTo(19.0, 1);
    expect(totalFallDamage).toBe(12);
    expect(effectiveHp(dropper)).toBe(88);
    expect(dropper.alive).toBe(true);

    // Short drop of 13 voxels should deal 0 fall damage
    const shortDrop = makeUnit({
      pos: { x: 40.5, y: 23 + UNIT_COLLISION_RADIUS, z: 40.5 },
      grounded: false,
      fallStartY: 23 + UNIT_COLLISION_RADIUS,
    });
    for (let i = 0; i < 90; i++) {
      const res = stepUnitMovement(grid, shortDrop, { x: 0, z: 0 }, false, 4, FIXED_DT);
      expect(res.fallDamage).toBe(0);
    }
    expect(shortDrop.hp).toBe(100);

    // Drowning below waterLevel
    const swimmer = makeUnit({
      pos: { x: 10.5, y: 7.0, z: 10.5 },
      grounded: false,
      fallStartY: 7.0,
    });
    let drowned = false;
    for (let i = 0; i < 60; i++) {
      const res = stepUnitMovement(grid, swimmer, { x: 0, z: 0 }, false, 6.0, FIXED_DT);
      if (res.drowned) {
        drowned = true;
        break;
      }
    }
    expect(drowned).toBe(true);
    expect(swimmer.alive).toBe(false);
    expect(swimmer.hp).toBe(0);
    expect(swimmer.settled).toBe(true);
  });

  it('prevents a 90 v/s projectile from tunneling through a 1-voxel wall', () => {
    const grid = new VoxelGrid();
    // 1-voxel-thick wall at x = 50
    for (let y = 5; y <= 30; y++) {
      for (let z = 30; z <= 50; z++) {
        grid.set(50, y, z, VoxelMaterial.ROCK);
      }
    }

    const proj = makeProjectile({
      pos: { x: 40.5, y: 20.5, z: 40.5 },
      vel: { x: 90, y: 0, z: 0 },
    });

    let hitResult: ReturnType<typeof stepProjectile> | null = null;
    for (let i = 0; i < 30; i++) {
      const res = stepProjectile(grid, [], proj, { x: 0, z: 0 }, 2, FIXED_DT);
      if (res.hit) {
        hitResult = res;
        break;
      }
    }

    expect(hitResult).not.toBeNull();
    expect(hitResult!.hit).toBe(true);
    expect(hitResult!.bounced).toBe(false);
    expect(hitResult!.normal).toEqual({ x: -1, y: 0, z: 0 });
    expect(hitResult!.hitPoint!.x).toBeCloseTo(50, 2);
    expect(hitResult!.hitVoxel).toEqual({
      x: 50,
      y: Math.floor(hitResult!.hitPoint!.y),
      z: 40,
    });
    expect(proj.pos.x).toBeLessThanOrEqual(50.05);
  });

  it('bounces grenades off the floor and reduces vertical speed via restitution', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 20, 60, 35, 45, 9);

    const grenade = makeProjectile({
      weaponId: 'grenade',
      pos: { x: 40.5, y: 18.0, z: 40.5 },
      vel: { x: 6, y: -15, z: 0 },
      bounces: true,
      bounceRestitution: 0.55,
      fuse: 3.0,
    });

    let bounced = false;
    let speedBeforeBounce = 0;
    let vyAfterBounce = 0;

    for (let i = 0; i < 60; i++) {
      const prevVy = grenade.vel.y;
      const res = stepProjectile(grid, [], grenade, { x: 0, z: 0 }, 2, FIXED_DT);
      expect(res.hit).toBe(false);
      if (res.bounced) {
        bounced = true;
        speedBeforeBounce = Math.abs(prevVy - GRAVITY * FIXED_DT);
        vyAfterBounce = grenade.vel.y;
        break;
      }
    }

    expect(bounced).toBe(true);
    expect(vyAfterBounce).toBeGreaterThan(0);
    expect(vyAfterBounce).toBeLessThan(speedBeforeBounce * 0.65);
    expect(vyAfterBounce).toBeGreaterThan(speedBeforeBounce * 0.45);
    expect(grenade.pos.y).toBeGreaterThan(10.0);
  });

  it('steps falling objects onto solid terrain and detects drowning', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 35, 45, 35, 45, 9);

    const pos = { x: 40.5, y: 16.0, z: 40.5 };
    const vel = { x: 0, y: 0, z: 0 };
    let grounded = false;
    for (let i = 0; i < 60; i++) {
      const res = stepFallingObject(grid, pos, vel, 0.8, 4, FIXED_DT);
      if (res.grounded) {
        grounded = true;
        break;
      }
    }
    expect(grounded).toBe(true);
    expect(pos.y).toBeCloseTo(10.8, 2);

    // Over open water -> drowns
    const waterPos = { x: 10.5, y: 7.0, z: 10.5 };
    const waterVel = { x: 0, y: 0, z: 0 };
    let drowned = false;
    for (let i = 0; i < 60; i++) {
      const res = stepFallingObject(grid, waterPos, waterVel, 0.8, 6.0, FIXED_DT);
      if (res.drowned) {
        drowned = true;
        break;
      }
    }
    expect(drowned).toBe(true);
  });

  it('supports jumping, wall sliding, and caps extreme fall damage at 35', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 20, 60, 20, 60, 9);
    // Tall wall at x = 44 across z = 20..60
    for (let y = 10; y <= 20; y++) {
      for (let z = 20; z <= 60; z++) {
        grid.set(44, y, z, VoxelMaterial.ROCK);
      }
    }

    const jumper = makeUnit({ pos: { x: 35.5, y: 10 + UNIT_COLLISION_RADIUS, z: 40.5 } });
    const jumpRes = stepUnitMovement(grid, jumper, { x: 0, z: 0 }, true, 4, FIXED_DT);
    expect(jumpRes.jumped).toBe(true);
    expect(jumper.grounded).toBe(false);
    expect(jumper.vel.y).toBeCloseTo(JUMP_SPEED - GRAVITY * FIXED_DT, 4);

    // Let jumper land cleanly with 0 fall damage
    for (let i = 0; i < 90; i++) {
      const r = stepUnitMovement(grid, jumper, { x: 0, z: 0 }, false, 4, FIXED_DT);
      expect(r.fallDamage).toBe(0);
    }
    expect(jumper.grounded).toBe(true);

    // Wall slide: push diagonally into tall wall at x = 44 -> slides along +Z
    const slider = makeUnit({ pos: { x: 42.5, y: 10 + UNIT_COLLISION_RADIUS, z: 35.5 } });
    for (let i = 0; i < 30; i++) {
      stepUnitMovement(grid, slider, { x: 1, z: 1 }, false, 4, FIXED_DT);
    }
    expect(slider.pos.x).toBeLessThan(44 - UNIT_COLLISION_RADIUS + 0.15);
    expect(slider.pos.z).toBeGreaterThan(37.0);

    // Huge 30-voxel drop caps fall damage at 35
    const skydiver = makeUnit({
      pos: { x: 30.5, y: 41.2, z: 40.5 },
      grounded: false,
      fallStartY: 41.2,
    });
    let maxFallDmg = 0;
    for (let i = 0; i < 180; i++) {
      const r = stepUnitMovement(grid, skydiver, { x: 0, z: 0 }, false, 4, FIXED_DT);
      if (r.fallDamage > maxFallDmg) maxFallDmg = r.fallDamage;
    }
    expect(maxFallDmg).toBe(35);
    expect(effectiveHp(skydiver)).toBe(65);

    // Fall damage counts only the HP actually lost
    const frail = makeUnit({
      pos: { x: 30.5, y: 41.2, z: 40.5 },
      grounded: false,
      fallStartY: 41.2,
      hp: 10,
    });
    let frailDmg = 0;
    for (let i = 0; i < 180; i++) {
      const r = stepUnitMovement(grid, frail, { x: 0, z: 0 }, false, 4, FIXED_DT);
      if (r.fallDamage > frailDmg) frailDmg = r.fallDamage;
    }
    expect(frailDmg).toBe(10);
    expect(effectiveHp(frail)).toBe(0);
    expect(frail.alive).toBe(true); // beaten, but in play until the turn settles
  });

  it('handles projectile owner grace period, direct unit hits, wind, and drowning', () => {
    const grid = new VoxelGrid();
    const owner = makeUnit({ id: 'owner', pos: { x: 30.5, y: 15.5, z: 40.5 } });
    const enemy = makeUnit({ id: 'enemy', pos: { x: 38.5, y: 15.5, z: 40.5 } });

    // Fired from inside owner at age = 0: must ignore owner for age < 0.15s and hit enemy
    const proj = makeProjectile({
      ownerId: 'owner',
      age: 0,
      pos: { x: 30.5, y: 15.5, z: 40.5 },
      vel: { x: 35, y: 2, z: 0 },
      windFactor: 1.0,
    });

    let hitEnemyId: string | undefined;
    for (let i = 0; i < 30; i++) {
      const res = stepProjectile(grid, [owner, enemy], proj, { x: 0, z: 5 }, 2, FIXED_DT);
      if (res.hit) {
        hitEnemyId = res.hitUnitId;
        break;
      }
    }
    expect(hitEnemyId).toBe('enemy');
    // Wind pushed projectile slightly in +Z
    expect(proj.vel.z).toBeGreaterThan(0);

    // Projectile crossing waterLevel drowns
    const splasher = makeProjectile({
      pos: { x: 20.5, y: 7.0, z: 20.5 },
      vel: { x: 0, y: -20, z: 0 },
    });
    let drowned = false;
    for (let i = 0; i < 20; i++) {
      const res = stepProjectile(grid, [], splasher, { x: 0, z: 0 }, 6.0, FIXED_DT);
      if (res.drowned) {
        drowned = true;
        break;
      }
    }
    expect(drowned).toBe(true);
  });
});

describe('Explosion', () => {
  it('carves crater, applies radial falloff damage, and launches units upward with > 8 vel.y', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 30, 50, 30, 50, 10);

    const nearUnit = makeUnit({
      id: 'near',
      pos: { x: 41.5, y: 11 + UNIT_COLLISION_RADIUS, z: 40.5 },
      grounded: true,
      settled: true,
      sleepTimer: 0.5,
    });
    const farUnit = makeUnit({
      id: 'far',
      pos: { x: 44.5, y: 11 + UNIT_COLLISION_RADIUS, z: 40.5 },
      grounded: true,
      settled: true,
    });
    const outOfRange = makeUnit({
      id: 'safe',
      pos: { x: 55.0, y: 11 + UNIT_COLLISION_RADIUS, z: 40.5 },
    });

    const center = { x: 40.5, y: 11.2, z: 40.5 };
    const result = applyExplosion(grid, [nearUnit, farUnit, outOfRange], center, 4.5, 45, 24);

    expect(result.carvedCount).toBeGreaterThan(0);
    expect(result.rubble.length).toBeGreaterThan(0);
    expect(grid.isSolid(40, 10, 40)).toBe(false);

    // Near unit takes heavy damage and gets launched upward
    const nearHit = result.hits.find((h) => h.unitId === 'near');
    const farHit = result.hits.find((h) => h.unitId === 'far');
    const safeHit = result.hits.find((h) => h.unitId === 'safe');

    expect(nearHit).toBeDefined();
    expect(farHit).toBeDefined();
    expect(safeHit).toBeUndefined();
    expect(nearHit!.damage).toBeGreaterThan(farHit!.damage);
    expect(farHit!.damage).toBeGreaterThanOrEqual(5);

    expect(nearUnit.vel.y).toBeGreaterThan(8);
    expect(nearUnit.vel.x).toBeGreaterThan(0);
    expect(nearUnit.grounded).toBe(false);
    expect(nearUnit.settled).toBe(false);
    expect(nearUnit.sleepTimer).toBe(0);
    expect(outOfRange.hp).toBe(100);
  });

  it('records damage to come off at the settle, leaving a beaten ball in play, and skips dead units', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 35, 45, 35, 45, 10);

    const lowHp = makeUnit({ id: 'low', hp: 20, pos: { x: 40.5, y: 12.2, z: 40.5 } });
    const dead = makeUnit({ id: 'dead', hp: 0, alive: false, pos: { x: 40.5, y: 12.2, z: 40.5 } });

    const res = applyExplosion(grid, [lowHp, dead], { x: 40.5, y: 11.5, z: 40.5 }, 4.5, 45, 24);
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0].unitId).toBe('low');
    expect(res.hits[0].damage).toBe(20);
    expect(lowHp.hp).toBe(20);
    expect(lowHp.pendingDamage).toBe(20);
    expect(lowHp.alive).toBe(true);
  });

  it('the damage budget spends the requested damage', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 35, 45, 35, 45, 10);
    const u = makeUnit({ id: 'b', hp: 5, pos: { x: 40.5, y: 11.5, z: 40.5 } });
    const remainingDamage = { b: 40 };
    const res = applyExplosion(grid, [u], { x: 40.5, y: 11.5, z: 40.5 }, 4.5, 40, 24, remainingDamage);
    expect(res.hits[0].damage).toBe(5);
    expect(remainingDamage.b).toBe(0);
  });

  it('registers blast damage across the charred crater/fireball envelope via getExplosionDamageRadius', () => {
    const grid = new VoxelGrid();
    fillFlatFloor(grid, 30, 60, 30, 60, 10);

    const carveRadius = 4.5;
    const damageRadius = getExplosionDamageRadius(carveRadius);
    expect(damageRadius).toBeCloseTo(6.825, 2);

    // Unit standing at surface distance ~5.5 (inside charred rim / fireball, outside carveRadius 4.5)
    const rimUnit = makeUnit({ id: 'rim', pos: { x: 46.7, y: 12.2, z: 40.5 } });
    const outsideUnit = makeUnit({ id: 'outside', pos: { x: 52.0, y: 12.2, z: 40.5 } });

    const res = applyExplosion(grid, [rimUnit, outsideUnit], { x: 40.5, y: 11.5, z: 40.5 }, carveRadius, 45, 24);
    expect(res.hits.some((h) => h.unitId === 'rim')).toBe(true);
    expect(effectiveHp(rimUnit)).toBeLessThan(100);
    expect(outsideUnit.hp).toBe(100);
  });
});
