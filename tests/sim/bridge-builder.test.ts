import { effectiveHp } from '../../src/sim/physics/Damage';
import { describe, it, expect, vi } from 'vitest';
import {
  scaleBallSize,
  FIXED_DT,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type UnitState,
} from '../../src/sim/game/Types';
import {
  BRIDGE_SHAPE_LABELS,
  BRIDGE_SHAPE_ORDER,
  BRIDGE_UNIT_CLEARANCE,
  computeBridgeVoxels,
  stampBridgeVoxels,
  validateBridgePlacement,
} from '../../src/sim/game/BridgeBuilder';
import { FogOfWar } from '../../src/sim/game/FogOfWar';
import { HazardSystem } from '../../src/sim/game/HazardSystem';
import { applyExplosion } from '../../src/sim/physics/Explosion';
import { stepUnitMovement } from '../../src/sim/physics/PhysicsStepper';
import { VoxelGrid } from '../../src/sim/voxel/VoxelGrid';

function makeUnit(overrides: Partial<UnitState> = {}): UnitState {
  const pos = overrides.pos ?? { x: 40.5, y: 11.2, z: 40.5 };
  return {
    id: 'u1',
    teamIndex: 0,
    nationId: 'poland',
    name: 'Poland',
    hp: 100,
    maxHp: 150,
    alive: true,
    poisoned: false,
    frozen: false,
    pos: { ...pos },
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
    ...overrides,
  };
}

function fillFloor(
  grid: VoxelGrid,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  topY: number,
  mat: VoxelMaterial = VoxelMaterial.GRASS,
): void {
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      for (let y = 0; y <= topY; y++) {
        grid.set(x, y, z, y === 0 ? VoxelMaterial.BEDROCK : mat);
      }
    }
  }
}

describe('BridgeBuilder', () => {
  it('exports expected shape order, labels, and unit clearance constant', () => {
    expect(BRIDGE_SHAPE_ORDER).toEqual(['flat', 'ramp', 'wall']);
    expect(BRIDGE_SHAPE_LABELS).toEqual({
      flat: 'Flat Bridge',
      ramp: '30° Ramp',
      wall: 'Blast Wall',
    });
    expect(BRIDGE_UNIT_CLEARANCE).toBeCloseTo(UNIT_COLLISION_RADIUS + 0.6, 5);
    expect(BRIDGE_UNIT_CLEARANCE).toBeCloseTo(1.5, 5);
  });

  it('computes exact flat, ramp, and wall footprints and deduplicates rotated voxels', () => {
    const center = { x: 40.2, y: 12.9, z: 40.4 };

    // Flat: 9x1x3 = 27 voxels at y = floor(12.9) = 12
    const flat = computeBridgeVoxels(center, 0, 'flat');
    expect(flat).toHaveLength(27);
    expect(flat.every((v) => v.y === 12)).toBe(true);
    expect(Math.min(...flat.map((v) => v.x))).toBe(36);
    expect(Math.max(...flat.map((v) => v.x))).toBe(44);
    expect(Math.min(...flat.map((v) => v.z))).toBe(39);
    expect(Math.max(...flat.map((v) => v.z))).toBe(41);

    // Ramp: 9x5x3 with zero diagonal gaps (lx=-4,-3 -> 1 layer; lx=-2..4 -> 2 layers => (2 + 14) * 3 = 48)
    const ramp = computeBridgeVoxels(center, 0, 'ramp');
    expect(ramp).toHaveLength(48);
    expect(Math.min(...ramp.map((v) => v.y))).toBe(12);
    expect(Math.max(...ramp.map((v) => v.y))).toBe(16);
    // Verify no diagonal step gap at lx = -2 (x=38, topY=1 -> must include y=12 AND y=13)
    const rampKeys = new Set(ramp.map((v) => `${v.x},${v.y},${v.z}`));
    expect(rampKeys.has('38,12,40')).toBe(true);
    expect(rampKeys.has('38,13,40')).toBe(true);
    expect(rampKeys.has('44,15,40')).toBe(true);
    expect(rampKeys.has('44,16,40')).toBe(true);

    // Wall: 2x5x7 = 70 voxels
    const wall = computeBridgeVoxels(center, 0, 'wall');
    expect(wall).toHaveLength(70);
    expect(Math.min(...wall.map((v) => v.x))).toBe(40);
    expect(Math.max(...wall.map((v) => v.x))).toBe(41);
    expect(Math.min(...wall.map((v) => v.y))).toBe(12);
    expect(Math.max(...wall.map((v) => v.y))).toBe(16);
    expect(Math.min(...wall.map((v) => v.z))).toBe(37);
    expect(Math.max(...wall.map((v) => v.z))).toBe(43);

    // 90° yaw rotation swaps X and Z spans for flat bridge
    const flat90 = computeBridgeVoxels(center, Math.PI / 2, 'flat');
    expect(flat90).toHaveLength(27);
    expect(Math.min(...flat90.map((v) => v.x))).toBe(39);
    expect(Math.max(...flat90.map((v) => v.x))).toBe(41);
    expect(Math.min(...flat90.map((v) => v.z))).toBe(36);
    expect(Math.max(...flat90.map((v) => v.z))).toBe(44);

    // 45° yaw rotation deduplicates all rounded coordinates
    const flat45 = computeBridgeVoxels(center, Math.PI / 4, 'flat');
    const keys45 = new Set(flat45.map((v) => `${v.x},${v.y},${v.z}`));
    expect(keys45.size).toBe(flat45.length);
    expect(flat45.length).toBeGreaterThan(0);
    expect(flat45.length).toBeLessThanOrEqual(27);
  });

  it('validates bounds, bedrock, water, fog, unit clearance, full-solid anti-waste, and cantilever overlap', () => {
    const grid = new VoxelGrid();
    const fogDisabled = new FogOfWar(2, false);
    const waterLevel = 6.0;

    // Open air placement above water -> valid
    const open = validateBridgePlacement(
      { x: 40, y: 12, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [],
      fogDisabled,
      null,
    );
    expect(open.valid).toBe(true);
    expect(open.voxels).toHaveLength(27);
    expect(open.emptyCount).toBe(27);

    // Rejects bedrock (y = 0)
    const bedrock = validateBridgePlacement(
      { x: 40, y: 0, z: 40 },
      0,
      'flat',
      grid,
      0,
      [],
      fogDisabled,
      null,
    );
    expect(bedrock.valid).toBe(false);

    // Rejects ceiling margin (gy >= sizeY - 2)
    const ceiling = validateBridgePlacement(
      { x: 40, y: grid.sizeY - 2, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [],
      fogDisabled,
      null,
    );
    expect(ceiling.valid).toBe(false);

    // Rejects horizontal board margin (gx < 1)
    const edge = validateBridgePlacement(
      { x: 3, y: 12, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [],
      fogDisabled,
      null,
    );
    expect(edge.valid).toBe(false);

    // Rejects below waterLevel
    const underwater = validateBridgePlacement(
      { x: 40, y: 5, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [],
      fogDisabled,
      null,
    );
    expect(underwater.valid).toBe(false);

    // Rejects unexplored fog when enabled
    const fogEnabled = new FogOfWar(2, true, 15);
    const scout = makeUnit({ id: 'scout', teamIndex: 0, pos: { x: 20, y: 12, z: 20 } });
    fogEnabled.update([scout], [], waterLevel, FIXED_DT);

    const unexplored = validateBridgePlacement(
      { x: 80, y: 12, z: 80 },
      0,
      'flat',
      grid,
      waterLevel,
      [scout],
      fogEnabled,
      0,
    );
    expect(unexplored.valid).toBe(false);

    const explored = validateBridgePlacement(
      { x: 26, y: 12, z: 20 },
      0,
      'flat',
      grid,
      waterLevel,
      [scout],
      fogEnabled,
      0,
    );
    expect(explored.valid).toBe(true);

    // Rejects burying an alive unit (< 1.5v from voxel center)
    const aliveNear = makeUnit({ id: 'near', pos: { x: 40.5, y: 13.8, z: 40.5 } }); // dist to (40.5, 12.5, 40.5) = 1.3 < 1.5
    const buried = validateBridgePlacement(
      { x: 40, y: 12, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [aliveNear],
      fogDisabled,
      null,
    );
    expect(buried.valid).toBe(false);

    // Allows dead unit at same spot or alive unit cleanly outside clearance
    const deadNear = makeUnit({ id: 'dead', alive: false, pos: { x: 40.5, y: 12.5, z: 40.5 } });
    const aliveClear = makeUnit({ id: 'clear', pos: { x: 40.5, y: 14.5, z: 40.5 } }); // dist = 2.0 > 1.5
    const cleared = validateBridgePlacement(
      { x: 40, y: 12, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [deadNear, aliveClear],
      fogDisabled,
      null,
    );
    expect(cleared.valid).toBe(true);

    // Build cliff from x = 30..40, y = 0..14, z = 35..45
    fillFloor(grid, 30, 40, 35, 45, 14, VoxelMaterial.DIRT);

    // 100%-already-solid overlap -> emptyCount === 0 -> rejected!
    const fullyBuried = validateBridgePlacement(
      { x: 35, y: 12, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [],
      fogDisabled,
      null,
    );
    expect(fullyBuried.emptyCount).toBe(0);
    expect(fullyBuried.valid).toBe(false);

    // Cliffside cantilever partial overlap (x=37..40 solid, x=41..45 air) -> allowed!
    const cantilever = validateBridgePlacement(
      { x: 41, y: 12, z: 40 },
      0,
      'flat',
      grid,
      waterLevel,
      [],
      fogDisabled,
      null,
    );
    expect(cantilever.valid).toBe(true);
    expect(cantilever.emptyCount).toBeGreaterThan(0);
    expect(cantilever.emptyCount).toBeLessThan(cantilever.voxels.length);
  });

  it('stamps destructible ROCK voxels without overwriting existing solid terrain and allows carveCrater', () => {
    const grid = new VoxelGrid();
    fillFloor(grid, 30, 40, 35, 45, 12, VoxelMaterial.GRASS);
    grid.drainDirtyChunks();

    const voxels = computeBridgeVoxels({ x: 41, y: 12, z: 40 }, 0, 'flat');
    // x in [37..45]: x=37..40 (4 cols * 3 = 12 voxels) are already GRASS; x=41..45 (5 cols * 3 = 15 voxels) are AIR
    const placed = stampBridgeVoxels(grid, voxels);
    expect(placed).toBe(15);

    // Existing GRASS preserved; new cantilever voxels are ROCK
    expect(grid.get(40, 12, 40)).toBe(VoxelMaterial.GRASS);
    expect(grid.get(42, 12, 40)).toBe(VoxelMaterial.ROCK);
    expect(grid.get(45, 12, 40)).toBe(VoxelMaterial.ROCK);
    expect(grid.drainDirtyChunks().length).toBeGreaterThan(0);

    // Bridges are fully destructible via carveCrater
    const carve = grid.carveCrater({ x: 43.5, y: 12.5, z: 40.5 }, 2.5);
    expect(carve.carvedCount).toBeGreaterThan(0);
    expect(grid.isSolid(43, 12, 40)).toBe(false);
  });
});

describe('Low-G & Frozen physics/damage hooks', () => {
  it('stepUnitMovement with gravityScale = 0.48 yields > 5v jump apex and softened fall damage', () => {
    const grid = new VoxelGrid();
    fillFloor(grid, 20, 60, 20, 60, 9, VoxelMaterial.ROCK);

    const startY = 10 + UNIT_COLLISION_RADIUS;
    const lowGUnit = makeUnit({ id: 'lunar', pos: { x: 40.5, y: startY, z: 40.5 } });
    let maxY = startY;

    stepUnitMovement(grid, lowGUnit, { x: 0, z: 0 }, true, 4, FIXED_DT, 0.48);
    for (let i = 0; i < 180; i++) {
      stepUnitMovement(grid, lowGUnit, { x: 0, z: 0 }, false, 4, FIXED_DT, 0.48);
      if (lowGUnit.pos.y > maxY) maxY = lowGUnit.pos.y;
    }

    expect(maxY - startY).toBeGreaterThan(5.0);
    expect(lowGUnit.grounded).toBe(true);

    // 19v drop: deals 12 damage at 1.0G, but 0 damage at 0.48G (19 * 0.48 = 9.12 <= 14)
    const dropY = 29 + UNIT_COLLISION_RADIUS;
    const normalDrop = makeUnit({
      id: 'norm-drop',
      pos: { x: 35.5, y: dropY, z: 40.5 },
      grounded: false,
      fallStartY: dropY,
    });
    const lunarDrop = makeUnit({
      id: 'lunar-drop',
      pos: { x: 45.5, y: dropY, z: 40.5 },
      grounded: false,
      fallStartY: dropY,
    });

    for (let i = 0; i < 180; i++) {
      stepUnitMovement(grid, normalDrop, { x: 0, z: 0 }, false, 4, FIXED_DT, 1.0);
      stepUnitMovement(grid, lunarDrop, { x: 0, z: 0 }, false, 4, FIXED_DT, 0.48);
    }

    expect(effectiveHp(normalDrop)).toBe(88);
    expect(lunarDrop.hp).toBe(100);
  });

  it('frozen units are immune to fall damage, explosions (damage + knockback), fire, and poison, while drowning still kills', () => {
    const grid = new VoxelGrid();
    fillFloor(grid, 25, 55, 25, 55, 9, VoxelMaterial.ROCK);

    // 1. Fall damage blocked when frozen
    const frozenDropper = makeUnit({
      id: 'ice-drop',
      frozen: true,
      pos: { x: 40.5, y: 35.2, z: 40.5 },
      grounded: false,
      fallStartY: 35.2,
    });
    for (let i = 0; i < 180; i++) {
      const res = stepUnitMovement(grid, frozenDropper, { x: 0, z: 0 }, false, 4, FIXED_DT);
      expect(res.fallDamage).toBe(0);
    }
    expect(frozenDropper.hp).toBe(100);
    expect(frozenDropper.alive).toBe(true);

    // 2. Drowning still kills frozen units
    const frozenSwimmer = makeUnit({
      id: 'ice-swim',
      frozen: true,
      pos: { x: 10.5, y: 7.0, z: 10.5 },
      grounded: false,
      fallStartY: 7.0,
    });
    let drowned = false;
    for (let i = 0; i < 60; i++) {
      const res = stepUnitMovement(grid, frozenSwimmer, { x: 0, z: 0 }, false, 6.0, FIXED_DT);
      if (res.drowned) {
        drowned = true;
        break;
      }
    }
    expect(drowned).toBe(true);
    expect(frozenSwimmer.alive).toBe(false);
    expect(frozenSwimmer.hp).toBe(0);

    // 3. Explosion deals 0 damage and 0 knockback to frozen units
    const frozenTarget = makeUnit({
      id: 'ice-blast',
      frozen: true,
      pos: { x: 41.5, y: 11.2, z: 40.5 },
    });
    const normalTarget = makeUnit({
      id: 'norm-blast',
      frozen: false,
      pos: { x: 39.5, y: 11.2, z: 40.5 },
    });
    const blast = applyExplosion(
      grid,
      [frozenTarget, normalTarget],
      { x: 40.5, y: 11.2, z: 40.5 },
      4.5,
      50,
      25,
    );
    expect(blast.hits.some((h) => h.unitId === 'ice-blast')).toBe(false);
    expect(blast.hits.some((h) => h.unitId === 'norm-blast')).toBe(true);
    expect(frozenTarget.hp).toBe(100);
    expect(frozenTarget.vel).toEqual({ x: 0, y: 0, z: 0 });
    expect(effectiveHp(normalTarget)).toBeLessThan(100);

    // 4. HazardSystem fire embers, gas clouds, and turn-end poison ticks skip frozen units
    const hs = new HazardSystem();
    const onFireDamage = vi.fn();
    const onGasPoison = vi.fn();
    const onMineTriggered = vi.fn();
    const onPoisonTick = vi.fn();

    const frozenHazardUnit = makeUnit({
      id: 'ice-haz',
      frozen: true,
      poisoned: false,
      pos: { x: 40.5, y: 11.2, z: 40.5 },
    });
    const frozenAlreadyPoisoned = makeUnit({
      id: 'ice-pois',
      frozen: true,
      poisoned: true,
      hp: 50,
      pos: { x: 46.5, y: 11.2, z: 40.5 },
    });

    hs.fireEmbers.push({
      id: 'e1',
      ownerTeamIndex: 1,
      pos: { x: 40.5, y: 10.2, z: 40.5 },
      vel: { x: 0, y: 0, z: 0 },
      life: 3.0,
      maxLife: 3.0,
      grounded: true,
      lastScorchedKey: null,
      burnCooldowns: {},
    });
    hs.spawnGasCloud({ x: 40.5, y: 11.2, z: 40.5 }, 1);

    hs.step(
      FIXED_DT,
      grid,
      [frozenHazardUnit, frozenAlreadyPoisoned],
      [],
      4,
      { x: 0, z: 0 },
      { onFireDamage, onGasPoison, onMineTriggered },
    );

    expect(onFireDamage).not.toHaveBeenCalled();
    expect(onGasPoison).not.toHaveBeenCalled();
    expect(frozenHazardUnit.poisoned).toBe(false);
    expect(frozenHazardUnit.vel).toEqual({ x: 0, y: 0, z: 0 });

    hs.applyTurnEndPoisonTicks([frozenAlreadyPoisoned], onPoisonTick);
    expect(onPoisonTick).not.toHaveBeenCalled();
    expect(frozenAlreadyPoisoned.hp).toBe(50);
  });
});
