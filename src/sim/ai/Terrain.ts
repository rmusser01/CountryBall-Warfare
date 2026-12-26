// The ground as the computer player reads it: where a ball can stand or walk, drops, water and mines
// close by, and whether terrain is in the way.
import type { MatchEngine } from '../game/MatchEngine';
import { UNIT_COLLISION_RADIUS, type UnitState, type Vec3 } from '../game/Types';
import { gripUnder } from '../physics/PhysicsStepper';
import { raycastVoxels } from '../physics/VoxelRaycast';
import { distance3 } from '../core/math';

export const MINE_AVOID_DIST = 4.5;

/** Spare ground a sliding CPU keeps between where it would stop and the sea. */
const SLIDE_MARGIN = 1.9;
const CLIFF_DROP_LIMIT = 4;
export const TREMOR_EDGE_MAX_DIST = 12;
const TREMOR_EDGE_DROP = 4;

/**
 * Ground probes start this far above the reference floor. A ball (1.8 tall) can't pass under
 * anything lower, and on a strip a girder or ceiling any higher must not pass for the ground.
 */
export const PROBE_RISE = 2;

/** Probe headings: the 8 compass points in 3D, only ±x on a Side View strip. */
export const COMPASS_8 = Array.from({ length: 8 }, (_, i) => {
  const angle = (i * Math.PI) / 4;
  return { x: Math.cos(angle), z: Math.sin(angle) };
});

export const STRIP_HEADINGS = [
  { x: 1, z: 0 },
  { x: -1, z: 0 },
];

/** Ground y at (x, z) for something at height `fromY`. Walking stays blocked by the callers' `ground - prevFloor > 1` checks. */
export function groundYAt(engine: MatchEngine, x: number, z: number, fromY: number): number {
  return engine.grid.groundAt(x, fromY, z);
}

export function getUnitFloorY(engine: MatchEngine, pos: Vec3): number {
  const footY = Math.floor(pos.y - UNIT_COLLISION_RADIUS - 0.1);
  const surfY = groundYAt(engine, pos.x, pos.z, footY);
  if (surfY < 0) return footY;
  return Math.min(surfY, footY);
}

export function isTileDryAndSafe(
  engine: MatchEngine,
  x: number,
  z: number,
  referenceFloorY: number,
): boolean {
  const offZ = !engine.grid.strip && (z < 2 || z >= engine.grid.sizeZ - 2);
  if (x < 2 || x >= engine.grid.sizeX - 2 || offZ) {
    return false;
  }
  const surfaceY = groundYAt(engine, x, z, referenceFloorY + PROBE_RISE);
  if (surfaceY < 0 || surfaceY < engine.waterLevel + 1) {
    return false;
  }
  if (referenceFloorY - surfaceY > CLIFF_DROP_LIMIT) {
    return false;
  }
  return true;
}

export function hasArmedMineNear(
  engine: MatchEngine,
  pos: Vec3,
  radius: number,
  excludeMineId?: string,
): boolean {
  for (const mine of engine.mines) {
    if (mine.id === excludeMineId) continue;
    if (!mine.armed && !mine.triggered) continue;
    if (distance3(pos, mine.pos) < radius) {
      return true;
    }
  }
  return false;
}

export function hasCliffOrWaterNear(engine: MatchEngine, pos: Vec3, radius = 5): boolean {
  const refFloor = getUnitFloorY(engine, pos);
  for (const { x: dx, z: dz } of engine.grid.strip ? STRIP_HEADINGS : COMPASS_8) {
    for (const dist of [2.5, radius]) {
      const sx = pos.x + dx * dist;
      const sz = pos.z + dz * dist;
      if (!isTileDryAndSafe(engine, sx, sz, refFloor)) {
        return true;
      }
    }
  }
  return false;
}

export function hasCliffOrWaterInDir(
  engine: MatchEngine,
  pos: Vec3,
  dirX: number,
  dirZ: number,
  radius = 5,
): boolean {
  const len = Math.hypot(dirX, dirZ);
  if (len <= 1e-6) return hasCliffOrWaterNear(engine, pos, radius);
  const nx = dirX / len;
  const nz = dirZ / len;
  const refFloor = getUnitFloorY(engine, pos);
  for (const dist of [2, 3.5, radius]) {
    if (!isTileDryAndSafe(engine, pos.x + nx * dist, pos.z + nz * dist, refFloor)) {
      return true;
    }
  }
  return false;
}

/** Dry ground with no big drop just ahead or, on slippery ground, as far as a ball moving at `vel` would slide. */
export function isStepDirectionSafe(
  engine: MatchEngine,
  fromPos: Vec3,
  dirX: number,
  dirZ: number,
  checkMines: boolean,
  vel: Vec3,
): boolean {
  const len = Math.hypot(dirX, dirZ);
  if (len <= 1e-6) return true;
  const nx = dirX / len;
  const nz = dirZ / len;
  const refFloor = getUnitFloorY(engine, fromPos);
  let floor = refFloor;
  let brake = gripUnder(engine.grid, fromPos).brake;
  const clearAt = (dist: number, fromFloor: number): boolean => {
    const px = fromPos.x + nx * dist;
    const pz = fromPos.z + nz * dist;
    if (!isTileDryAndSafe(engine, px, pz, fromFloor)) return false;
    floor = groundYAt(engine, px, pz, fromFloor + PROBE_RISE);
    const probePos: Vec3 = { x: px, y: floor + 1 + UNIT_COLLISION_RADIUS, z: pz };
    brake = Math.min(brake, gripUnder(engine.grid, probePos).brake);
    return !(checkMines && hasArmedMineNear(engine, probePos, MINE_AVOID_DIST));
  };

  for (const dist of [1.0, 2.0, 2.6]) {
    if (!clearAt(dist, refFloor)) return false;
  }
  const speed = Math.max(0, vel.x * nx + vel.z * nz);
  const reach = SLIDE_MARGIN + (speed * speed) / (2 * brake); // brake is Infinity on ground that grips
  for (let dist = 3.6; dist - 1 < reach; dist++) {
    if (!clearAt(Math.min(dist, reach), floor)) return false;
  }
  return true;
}

export function isPathSafeForMove(engine: MatchEngine, fromPos: Vec3, toPos: Vec3): boolean {
  const dx = toPos.x - fromPos.x;
  const dz = toPos.z - fromPos.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= 0.1) return true;
  const nx = dx / dist;
  const nz = dz / dist;
  let prevFloor = getUnitFloorY(engine, fromPos);

  const steps = Math.max(2, Math.ceil(dist + 1));
  for (let i = 1; i <= steps; i++) {
    const d = Math.min(dist + 0.8, i);
    const px = fromPos.x + nx * d;
    const pz = fromPos.z + nz * d;
    if (!isTileDryAndSafe(engine, px, pz, prevFloor)) {
      return false;
    }
    const surfY = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
    if (surfY - prevFloor > 1) {
      return false;
    }
    const probePos: Vec3 = { x: px, y: surfY + 1 + UNIT_COLLISION_RADIUS, z: pz };
    if (hasArmedMineNear(engine, probePos, MINE_AVOID_DIST)) {
      return false;
    }
    prevFloor = surfY;
  }
  return true;
}

export function hasSafeRetreatPath(engine: MatchEngine, origin: Vec3): boolean {
  const refFloor = getUnitFloorY(engine, origin);
  for (const { x: dx, z: dz } of engine.grid.strip ? STRIP_HEADINGS : COMPASS_8) {
    let safeSteps = 0;
    let prevFloor = refFloor;
    for (let step = 1; step <= 7; step++) {
      const px = origin.x + dx * step;
      const pz = origin.z + dz * step;
      if (!isTileDryAndSafe(engine, px, pz, prevFloor)) break;
      const sy = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
      if (sy - prevFloor > 1) break;
      const probePos: Vec3 = { x: px, y: sy + 1 + UNIT_COLLISION_RADIUS, z: pz };
      if (hasArmedMineNear(engine, probePos, MINE_AVOID_DIST)) break;
      prevFloor = sy;
      safeSteps++;
    }
    if (safeSteps >= 6) {
      return true;
    }
  }
  return false;
}

/**
 * Horizontal distance from a unit to the nearest ledge (surface ≥ 4v below its feet) or water,
 * sampled in 8 directions (±x on a strip) at 1v steps up to 12v. Returns 12 when no edge is found.
 */
export function getEdgeProximity(engine: MatchEngine, pos: Vec3): number {
  const feetY = getUnitFloorY(engine, pos);
  const headings = engine.grid.strip ? STRIP_HEADINGS : COMPASS_8;
  for (let step = 1; step <= TREMOR_EDGE_MAX_DIST; step++) {
    for (const h of headings) {
      const surfY = groundYAt(engine, pos.x + h.x * step, pos.z + h.z * step, feetY + PROBE_RISE);
      if (surfY < 0 || surfY <= engine.waterLevel || feetY - surfY >= TREMOR_EDGE_DROP) {
        return step;
      }
    }
  }
  return TREMOR_EDGE_MAX_DIST;
}

export function isSteepTerrainAt(engine: MatchEngine, pos: Vec3): boolean {
  if (hasCliffOrWaterNear(engine, pos, 4)) {
    return true;
  }
  const fromY = pos.y + PROBE_RISE;
  const s0 = groundYAt(engine, pos.x, pos.z, fromY);
  const offsets: ReadonlyArray<[number, number]> = engine.grid.strip
    ? [
        [2, 0],
        [-2, 0],
      ]
    : [
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2],
      ];
  for (const [ox, oz] of offsets) {
    const sy = groundYAt(engine, pos.x + ox, pos.z + oz, fromY);
    if (sy < 0 || Math.abs(sy - s0) >= 3) {
      return true;
    }
  }
  return false;
}

export function hasBlockedTerrainLos(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
): boolean {
  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const dx = enemy.pos.x - origin.x;
  const dy = enemy.pos.y - origin.y;
  const dz = enemy.pos.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 0.5) return false;
  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  return raycastVoxels(engine.grid, origin, dir, Math.max(0.1, dist - 0.8)).hit;
}
