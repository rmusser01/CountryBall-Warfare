import { addPendingDamage } from './Damage';
import {
  GRID_X,
  GRID_Z,
  UNIT_COLLISION_RADIUS,
  VoxelMaterial,
  type ProjectileState,
  type UnitState,
  type Vec3,
} from '../core/Types';
import { CLIMB_SPEED, drowns, isSubmerged, RUN_SCALE, SWIM_SPEED, swims, wears } from './Shoes';
import { holdOnPlane } from '../voxel/StripPlane';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { estimateSurfaceNormal } from './SurfaceNormal';
import { raycastUnits, raycastVoxels } from './VoxelRaycast';

export const GRAVITY = 32;
export const MOVE_SPEED = 9.5;
export const JUMP_SPEED = 13.5;
export const BOARD_OUT_MARGIN = 12;
/** A Torpedo's blocks per second under water. */
export const TORPEDO_SPEED = 20;

const MAX_SUBSTEP_DIST = 0.35;
const OVERLAP_EPS = 1e-3;
export const GROUND_PROBE_DIST = 0.08;
const NEAR_GROUND_PROBE_DIST = 0.15;
const STEP_UP_MAX_HEIGHT = 1.15;
const SLEEP_SPEED_THRESHOLD = 0.08;
const SLEEP_TIME_THRESHOLD = 0.25;
/** Falls up to this many blocks don't hurt. */
const FALL_DAMAGE_MIN_DIST = 14;
const FALL_DAMAGE_SCALE = 2.5;
const FALL_DAMAGE_MAX = 35;
const PROJECTILE_OWNER_GRACE_SECONDS = 0.15;
const PROJECTILE_BOUNCE_NUDGE = 0.08;
const PROJECTILE_TANGENTIAL_DAMP = 0.82;
const DEFAULT_BOUNCE_RESTITUTION = 0.55;
/** A bounce that would leave less normal speed than this (blocks/s) rolls instead. */
const PROJECTILE_ROLL_SPEED = 4;
/** Ground steeper than 60° (normal y below this) is bounced off, never rolled on. */
const PROJECTILE_ROLL_MIN_NY = 0.5;
/** Rolling friction: a Coulomb part (× the ground's push) plus a speed-proportional drag (1/s). */
const PROJECTILE_ROLL_FRICTION = 0.1;
const PROJECTILE_ROLL_DRAG = 1;
/**
 * A rolling projectile with no block this close under it (along its ground normal) is airborne.
 * It reaches across the gap below a 1:k staircase's step edge, so friction keeps acting there.
 */
const PROJECTILE_ROLL_PROBE = 1.2;
/** A riser whose fitted slope leans out of it less than this (n · face, ~9°) is a bump, not a staircase step. */
const PROJECTILE_RISER_MIN_LEAN = 0.15;
/** Within this of the ground (the bounce nudge plus a margin) a rolling projectile is held to it; further up, it falls. */
const PROJECTILE_ROLL_TOUCH = 0.15;
/** Knocked balls skid with Coulomb friction at this angle on a Side View strip: μ = tan 24° ≈ 0.445. */
export const SKID_FRICTION_ANGLE_DEG = 24;
/** In 3D the ball grips more: 50° (μ ≈ 1.19), so it stops on slopes that would send it into the sea. */
export const SKID_FRICTION_ANGLE_3D_DEG = 50;
const SKID_MU = Math.tan((SKID_FRICTION_ANGLE_DEG * Math.PI) / 180);
const SKID_MU_3D = Math.tan((SKID_FRICTION_ANGLE_3D_DEG * Math.PI) / 180);

/** How a ball moves on a kind of ground. */
export interface GroundGrip {
  /** Walking speed, × `MOVE_SPEED`. */
  speed: number;
  /** The most walking can change the ball's speed with keys held, and with none (blocks/s²). */
  push: number;
  brake: number;
  /** A knocked ball's skid friction, × the usual, in 3D and in Side View (where balls skid further anyway). */
  skid3D: number;
  skidStrip: number;
}
const NORMAL_GRIP: GroundGrip = { speed: 1, push: Infinity, brake: Infinity, skid3D: 1, skidStrip: 1 };
const GRIPS: Partial<Record<VoxelMaterial, GroundGrip>> = {
  [VoxelMaterial.SAND]: { ...NORMAL_GRIP, speed: 0.75, skid3D: 1.6, skidStrip: 1.6 },
  [VoxelMaterial.ICE]: { speed: 1, push: 19, brake: 14.6, skid3D: 0.35, skidStrip: 0.5 },
  [VoxelMaterial.OIL]: { speed: 1, push: 11.4, brake: 7.3, skid3D: 0.15, skidStrip: 0.25 },
};
/**
 * The grip under a ball's centre: its ground may be a block down, below a step edge, but no further.
 * Past the lip of a drop, the block the ball still rests on counts instead.
 */
export function gripUnder(grid: VoxelGrid, pos: Vec3, shoes?: UnitState['shoes']): GroundGrip {
  const y = pos.y - UNIT_COLLISION_RADIUS - 0.5;
  const mat = grid.get(pos.x, y, pos.z) || grid.get(pos.x, y - 1, pos.z) || lipUnder(grid, pos);
  if (mat === VoxelMaterial.ICE && shoes?.kind === 'ice_shoes') return NORMAL_GRIP;
  return GRIPS[mat] ?? NORMAL_GRIP;
}
/** Ground a ball slides on. */
export function isSlippery(grid: VoxelGrid, pos: Vec3, shoes?: UnitState['shoes']): boolean {
  return gripUnder(grid, pos, shoes).brake < Infinity;
}
/** The nearest block at a ball's feet with nothing under its centre, or AIR. */
function lipUnder(grid: VoxelGrid, pos: Vec3): VoxelMaterial {
  const x0 = Math.floor(pos.x);
  const y = pos.y - UNIT_COLLISION_RADIUS - 0.01;
  const z0 = Math.floor(pos.z);
  let nearest = UNIT_COLLISION_RADIUS;
  let mat = VoxelMaterial.AIR;
  for (let z = z0 - 1; z <= z0 + 1; z++) {
    for (let x = x0 - 1; x <= x0 + 1; x++) {
      const m = grid.get(x, y, z);
      const d = Math.hypot(pos.x - clamp(pos.x, x, x + 1), pos.z - clamp(pos.z, z, z + 1));
      if (m !== VoxelMaterial.AIR && d < nearest) {
        nearest = d;
        mat = m;
      }
    }
  }
  return mat;
}
/** Ranged hits (blasts and guns) push this much of their strength in 3D; Side View keeps the full push. */
export const PUSH_SCALE_3D = 0.76;
export function rangedPush(grid: VoxelGrid, strength: number): number {
  return grid.strip ? strength : strength * PUSH_SCALE_3D;
}
/** A skidding ball that runs off a step keeps to ground up to this far below it (one block and a bit). */
const SKID_SNAP_DIST = 1.1;
const UP: Vec3 = { x: 0, y: 1, z: 0 };

export function isOutOfBoard(pos: Vec3, grid?: VoxelGrid): boolean {
  const maxX = grid ? grid.sizeX : GRID_X;
  const maxZ = grid ? grid.sizeZ : GRID_Z;
  return (
    pos.x < -BOARD_OUT_MARGIN ||
    pos.x > maxX + BOARD_OUT_MARGIN ||
    pos.z < -BOARD_OUT_MARGIN ||
    pos.z > maxZ + BOARD_OUT_MARGIN ||
    pos.y < -BOARD_OUT_MARGIN
  );
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function overlapsSolid(
  grid: VoxelGrid,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): boolean {
  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(cx - radius);
  const maxX = Math.floor(cx + radius);
  const minY = Math.floor(cy - radius);
  const maxY = Math.floor(cy + radius);
  const minZ = Math.floor(cz - radius);
  const maxZ = Math.floor(cz + radius);

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(cx, ix, ix + 1);
        const qy = clamp(cy, iy, iy + 1);
        const qz = clamp(cz, iz, iz + 1);
        const dx = cx - qx;
        const dy = cy - qy;
        const dz = cz - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          return true;
        }
      }
    }
  }
  return false;
}

function tryStepUp(
  grid: VoxelGrid,
  pos: Vec3,
  targetX: number,
  targetZ: number,
  radius: number,
  canStepUp: boolean,
  maxHeight = STEP_UP_MAX_HEIGHT,
): boolean {
  if (!canStepUp) return false;

  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(targetX - radius);
  const maxX = Math.floor(targetX + radius);
  const minY = Math.floor(pos.y - radius);
  const maxY = Math.floor(pos.y + radius);
  const minZ = Math.floor(targetZ - radius);
  const maxZ = Math.floor(targetZ + radius);

  let maxBlockY = -Infinity;
  let requiredClearanceY = pos.y;

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(targetX, ix, ix + 1);
        const qy = clamp(pos.y, iy, iy + 1);
        const qz = clamp(targetZ, iz, iz + 1);
        const dx = targetX - qx;
        const dy = pos.y - qy;
        const dz = targetZ - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          if (iy > maxBlockY) maxBlockY = iy;
          const horizSq = dx * dx + dz * dz;
          const topY = iy + 1 + Math.sqrt(Math.max(0, radius * radius - horizSq));
          if (topY > requiredClearanceY) requiredClearanceY = topY;
        }
      }
    }
  }

  if (maxBlockY === -Infinity) return false;

  const fullTopY = maxBlockY + 1 + radius;
  if (fullTopY - pos.y > maxHeight || fullTopY <= pos.y) {
    return false;
  }

  const stepY = Math.min(fullTopY, Math.max(pos.y, requiredClearanceY + OVERLAP_EPS));
  if (overlapsSolid(grid, targetX, stepY, targetZ, radius)) {
    return false;
  }

  pos.x = targetX;
  pos.z = targetZ;
  pos.y = stepY;
  return true;
}

function resolveLandingY(
  grid: VoxelGrid,
  cx: number,
  prevY: number,
  nextY: number,
  cz: number,
  radius: number,
): number | null {
  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(cx - radius);
  const maxX = Math.floor(cx + radius);
  const minY = Math.floor(nextY - radius);
  const maxY = Math.floor(nextY + radius);
  const minZ = Math.floor(cz - radius);
  const maxZ = Math.floor(cz + radius);

  let hitAny = false;
  let maxTopY = -Infinity;

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(cx, ix, ix + 1);
        const qy = clamp(nextY, iy, iy + 1);
        const qz = clamp(cz, iz, iz + 1);
        const dx = cx - qx;
        const dy = nextY - qy;
        const dz = cz - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          hitAny = true;
          if (iy + 0.5 < prevY + 0.25) {
            const horizSq = dx * dx + dz * dz;
            const topY = iy + 1 + Math.sqrt(Math.max(0, radius * radius - horizSq));
            if (topY > maxTopY) maxTopY = topY;
          }
        }
      }
    }
  }

  if (!hitAny) return null;
  return maxTopY > -Infinity ? maxTopY : prevY;
}

function resolveCeilingY(
  grid: VoxelGrid,
  cx: number,
  prevY: number,
  nextY: number,
  cz: number,
  radius: number,
): number | null {
  const effectiveR = Math.max(0, radius - OVERLAP_EPS);
  const rSq = effectiveR * effectiveR;

  const minX = Math.floor(cx - radius);
  const maxX = Math.floor(cx + radius);
  const minY = Math.floor(nextY - radius);
  const maxY = Math.floor(nextY + radius);
  const minZ = Math.floor(cz - radius);
  const maxZ = Math.floor(cz + radius);

  let hitAny = false;
  let minBottomY = Infinity;

  for (let iy = minY; iy <= maxY; iy++) {
    for (let iz = minZ; iz <= maxZ; iz++) {
      for (let ix = minX; ix <= maxX; ix++) {
        if (!grid.isSolid(ix, iy, iz)) continue;
        const qx = clamp(cx, ix, ix + 1);
        const qy = clamp(nextY, iy, iy + 1);
        const qz = clamp(cz, iz, iz + 1);
        const dx = cx - qx;
        const dy = nextY - qy;
        const dz = cz - qz;
        if (dx * dx + dy * dy + dz * dz < rSq) {
          hitAny = true;
          if (iy + 0.5 > prevY - 0.25) {
            const horizSq = dx * dx + dz * dz;
            const bottomY = iy - Math.sqrt(Math.max(0, radius * radius - horizSq));
            if (bottomY < minBottomY) minBottomY = bottomY;
          }
        }
      }
    }
  }

  if (!hitAny) return null;
  if (minBottomY < Infinity) {
    return Math.min(nextY, Math.max(prevY, minBottomY));
  }
  return prevY;
}

/** The single way to push a unit: adds `impulse` and wakes it, knocked until it settles. */
export function applyKnockback(unit: UnitState, impulse: Vec3): void {
  unit.vel.x += impulse.x;
  unit.vel.y += impulse.y;
  unit.vel.z += impulse.z;
  unit.grounded = false;
  unit.settled = false;
  unit.sleepTimer = 0;
  unit.fallStartY = unit.pos.y;
  unit.moveState = 'knocked';
}

/** The smoothed ground normal of the column under a ball's centre (its ground may be below a step edge). */
function groundNormalUnder(grid: VoxelGrid, pos: Vec3): Vec3 {
  const top = grid.floorBelow(pos.x, pos.y - UNIT_COLLISION_RADIUS, pos.z) + 1;
  return estimateSurfaceNormal(grid, { x: pos.x, y: top, z: pos.z }, UP);
}

/**
 * A knocked ball touching the ground that has just lost its footing stays on the ground if there is
 * ground within `SKID_SNAP_DIST` below: it rolls over step edges and down staircases instead of hopping
 * off each one (no friction-free hops, no fall damage). Over a cliff or ledge it falls as usual.
 * Returns the fall distance recorded since `fallStartY` if it snapped, else null.
 */
function keepSkidOnGround(grid: VoxelGrid, unit: UnitState, radius: number): number | null {
  if (unit.moveState !== 'knocked') return null;
  const y = resolveLandingY(grid, unit.pos.x, unit.pos.y, unit.pos.y - SKID_SNAP_DIST, unit.pos.z, radius);
  if (y === null || y >= unit.pos.y) return null;
  const fall = Math.max(0, unit.fallStartY - y);
  unit.pos.y = y;
  unit.vel.y = 0;
  unit.grounded = true;
  unit.fallStartY = y;
  return fall;
}

/**
 * One tick of a grounded knocked ball's skid on ground of normal `n`: gravity along the slope, then
 * Coulomb friction against the horizontal motion. So it slows by g(μ cos θ − sin θ) going downhill and
 * g(μ cos θ + sin θ) going uphill, and friction holds it still where the slope is below the friction angle
 * (24° on a strip, 50° in 3D).
 */
function skid(unit: UnitState, n: Vec3, g: number, dt: number, mu: number): void {
  unit.vel.x += g * n.x * dt;
  unit.vel.z += g * n.z * dt;
  const speed = Math.hypot(unit.vel.x, unit.vel.z);
  const slow = mu * g * n.y * dt;
  const keep = speed > slow ? (speed - slow) / speed : 0;
  unit.vel.x *= keep;
  unit.vel.z *= keep;
}

/** How fast water takes the speed out of a ball that was hit, per second. */
const WATER_DRAG = 4;
/** How fast a swimming ball takes up the keys' speed, or stops, per second. */
const SWIM_BLEND = 8;
/** Water lifts a ball in diving gear over a step, and from the surface onto land one block above the water. */
const WET_STEP = 1.3;
const CLIMB_OUT_STEP = 2.3;

/** How high a step a ball can take. */
function stepHeight(unit: UnitState, waterLevel: number): number {
  const deep = waterLevel - (unit.pos.y - UNIT_COLLISION_RADIUS);
  if (deep <= 0 || !(wears(unit, 'water_shoes') || wears(unit, 'scuba'))) return STEP_UP_MAX_HEIGHT;
  return deep < WET_STEP ? CLIMB_OUT_STEP : WET_STEP; // a swimmer floats 1.25 under the surface
}

/** Whether `pos` is over the board, which is as far as the sea goes. */
function overBoard(grid: VoxelGrid, pos: Vec3): boolean {
  return pos.x >= 0 && pos.x <= grid.sizeX && pos.z >= 0 && pos.z <= grid.sizeZ;
}

/**
 * One tick of a ball in scuba gear under water: no weight, the same speed every way, still when no key is
 * held. It stays below the surface unless a hit throws it out, never leaves the board, and climbs ashore
 * (`stepHeight`). Never `grounded`, so nothing on land (jumps, falls, grip) applies.
 */
function swim(
  grid: VoxelGrid,
  unit: UnitState,
  dir: Vec3,
  waterLevel: number,
  dt: number,
): { landedFallDist: number; fallDamage: number; drowned: boolean; jumped: boolean } {
  const { pos, vel } = unit;
  if (!overBoard(grid, pos)) return { landedFallDist: 0, fallDamage: 0, drowned: true, jumped: false };
  const knocked = unit.moveState === 'knocked';
  const mag = Math.hypot(dir.x, dir.y, dir.z);
  const held = !knocked && mag > 0.01;
  const keep = Math.exp(-(knocked ? WATER_DRAG : SWIM_BLEND) * dt);
  const top = held ? SWIM_SPEED / Math.max(1, mag) : 0;
  vel.x = dir.x * top + (vel.x - dir.x * top) * keep;
  vel.y = dir.y * top + (vel.y - dir.y * top) * keep;
  vel.z = dir.z * top + (vel.z - dir.z * top) * keep;
  holdOnPlane(grid, pos, vel);
  unit.grounded = false;

  const radius = UNIT_COLLISION_RADIUS;
  // Just under the line where a ball counts as under water, so it doesn't bob in and out.
  const surface = waterLevel + radius - 1.25;
  const steps = Math.max(1, Math.ceil((Math.hypot(vel.x, vel.y, vel.z) * dt) / MAX_SUBSTEP_DIST));
  const subDt = dt / steps;
  for (let s = 0; s < steps; s++) {
    for (const axis of ['x', 'z'] as const) {
      const to = { x: pos.x, z: pos.z };
      to[axis] += vel[axis] * subDt;
      to[axis] = clamp(to[axis], radius, (axis === 'x' ? grid.sizeX : grid.sizeZ) - radius); // not off the board
      if (to[axis] === pos[axis]) continue;
      if (!overlapsSolid(grid, to.x, pos.y, to.z, radius)) pos[axis] = to[axis];
      else if (!tryStepUp(grid, pos, to.x, to.z, radius, true, stepHeight(unit, waterLevel))) vel[axis] = 0;
    }
    let y = pos.y + vel.y * subDt;
    if (!knocked && vel.y > 0) y = Math.max(pos.y, Math.min(y, surface));
    const stop =
      vel.y > 0
        ? resolveCeilingY(grid, pos.x, pos.y, y, pos.z, radius)
        : resolveLandingY(grid, pos.x, pos.y, y, pos.z, radius);
    pos.y = stop ?? y;
    if (stop !== null || y === surface) vel.y = 0;
  }
  unit.fallStartY = pos.y;

  const still = !held && Math.hypot(vel.x, vel.y, vel.z) < SLEEP_SPEED_THRESHOLD;
  unit.sleepTimer = still ? unit.sleepTimer + dt : 0;
  unit.settled = still && unit.sleepTimer >= SLEEP_TIME_THRESHOLD;
  if (unit.settled) {
    unit.vel = { x: 0, y: 0, z: 0 };
    unit.moveState = 'normal';
  }
  return { landedFallDist: 0, fallDamage: 0, drowned: isOutOfBoard(pos, grid), jumped: false };
}

export function stepUnitMovement(
  grid: VoxelGrid,
  unit: UnitState,
  moveDir: { x: number; z: number },
  jump: boolean,
  waterLevel: number,
  dt: number,
  gravityScale = 1.0,
  /** Walking on its own feet, not driven by a tool: running and climbing shoes count. */
  onFoot = false,
  /** Up (above zero) and down for a swimming ball. */
  up = 0,
): { landedFallDist: number; fallDamage: number; drowned: boolean; jumped: boolean } {
  if (!unit.alive) {
    return { landedFallDist: 0, fallDamage: 0, drowned: false, jumped: false };
  }

  if (swims(unit, waterLevel)) return swim(grid, unit, { x: moveDir.x, y: up, z: moveDir.z }, waterLevel, dt);

  const radius = UNIT_COLLISION_RADIUS;
  const wasGrounded = unit.grounded;
  if (unit.moveState === 'knocked' && isSubmerged(unit, waterLevel)) {
    const keep = Math.exp(-WATER_DRAG * dt);
    unit.vel = { x: unit.vel.x * keep, y: unit.vel.y * keep, z: unit.vel.z * keep };
  }
  let jumped = false;
  const climber = onFoot && unit.moveState !== 'knocked' && wears(unit, 'climbing_shoes');
  const climbing = climber && unit.vel.y === CLIMB_SPEED; // as the last step left it

  // Horizontal movement control. A knocked ball ignores walk input and skids on the ground.
  const moveMag = Math.hypot(moveDir.x, moveDir.z);
  if (unit.moveState === 'knocked') {
    if (unit.grounded) {
      const grip = gripUnder(grid, unit.pos, unit.shoes);
      const mu = grid.strip ? SKID_MU * grip.skidStrip : SKID_MU_3D * grip.skid3D;
      skid(unit, groundNormalUnder(grid, unit.pos), GRAVITY * gravityScale, dt, mu);
    }
  } else if (unit.grounded) {
    const grip = gripUnder(grid, unit.pos, unit.shoes);
    const { x: vx, z: vz } = unit.vel;
    if (moveMag > 0.01) {
      const top = MOVE_SPEED * grip.speed * (onFoot && wears(unit, 'running_shoes') ? RUN_SCALE : 1);
      const targetVx = (moveDir.x / moveMag) * top;
      const targetVz = (moveDir.z / moveMag) * top;
      const blend = Math.min(1, 18 * dt);
      unit.vel.x += (targetVx - unit.vel.x) * blend;
      unit.vel.z += (targetVz - unit.vel.z) * blend;
      unit.settled = false;
      unit.sleepTimer = 0;
    } else {
      const damp = Math.exp(-14 * dt);
      unit.vel.x *= damp;
      unit.vel.z *= damp;
    }
    // Slippery ground lets go: keys and braking change the speed only so fast.
    const most = (moveMag > 0.01 ? grip.push : grip.brake) * dt;
    const change = Math.hypot(unit.vel.x - vx, unit.vel.z - vz);
    if (change > most) {
      unit.vel.x = vx + ((unit.vel.x - vx) * most) / change;
      unit.vel.z = vz + ((unit.vel.z - vz) * most) / change;
    }
  } else if (moveMag > 0.01) {
    const targetVx = (moveDir.x / moveMag) * MOVE_SPEED;
    const targetVz = (moveDir.z / moveMag) * MOVE_SPEED;
    const airBlend = Math.min(1, 3 * dt);
    const before = Math.hypot(unit.vel.x, unit.vel.z);
    const along = unit.vel.x * moveDir.x + unit.vel.z * moveDir.z;
    unit.vel.x += (targetVx - unit.vel.x) * airBlend;
    unit.vel.z += (targetVz - unit.vel.z) * airBlend;
    // Keys steer a ball flying faster than they can push but never brake it, unless held against the flight.
    // The epsilon keeps a walking-speed jump out of this despite float rounding.
    if (before > MOVE_SPEED + 1e-6 && along >= 0) {
      const keep = before / Math.hypot(unit.vel.x, unit.vel.z);
      unit.vel.x *= keep;
      unit.vel.z *= keep;
    }
  }

  // Jump
  if (jump && unit.grounded && unit.moveState !== 'knocked') {
    unit.vel.y = JUMP_SPEED;
    unit.grounded = false;
    unit.settled = false;
    unit.sleepTimer = 0;
    unit.fallStartY = unit.pos.y;
    jumped = true;
  }

  // Gravity
  unit.vel.y -= GRAVITY * gravityScale * dt;
  holdOnPlane(grid, unit.pos, unit.vel);

  // Swept substeps (max displacement <= 0.35 <= 0.4 voxels per substep)
  const speed = Math.hypot(unit.vel.x, unit.vel.y, unit.vel.z);
  const steps = Math.max(1, Math.ceil((speed * dt) / MAX_SUBSTEP_DIST));
  const subDt = dt / steps;

  let landedFallDist = 0;
  /** How much of the keys' push a wall stopped in the last substep, of `moveMag` squared. */
  let walled = 0;
  /** A step one block high is not a wall, except to finish a climb over the top. */
  const isWall = (x: number, z: number) =>
    climber && (climbing || overlapsSolid(grid, x, unit.pos.y + 1, z, radius));

  for (let s = 0; s < steps; s++) {
    walled = 0;
    const canStepUp =
      unit.grounded ||
      overlapsSolid(grid, unit.pos.x, unit.pos.y - NEAR_GROUND_PROBE_DIST, unit.pos.z, radius);

    // 1. Horizontal movement with 1-voxel step-up & wall slide
    const dx = unit.vel.x * subDt;
    const dz = unit.vel.z * subDt;
    if (dx !== 0 || dz !== 0) {
      const nextX = unit.pos.x + dx;
      const nextZ = unit.pos.z + dz;
      if (!overlapsSolid(grid, nextX, unit.pos.y, nextZ, radius)) {
        unit.pos.x = nextX;
        unit.pos.z = nextZ;
      } else if (!tryStepUp(grid, unit.pos, nextX, nextZ, radius, canStepUp, stepHeight(unit, waterLevel))) {
        // Resolve X and Z independently (wall slide)
        if (dx !== 0) {
          const tryX = unit.pos.x + dx;
          if (!overlapsSolid(grid, tryX, unit.pos.y, unit.pos.z, radius)) {
            unit.pos.x = tryX;
          } else if (!tryStepUp(grid, unit.pos, tryX, unit.pos.z, radius, canStepUp, stepHeight(unit, waterLevel))) {
            unit.vel.x = 0;
            if (isWall(tryX, unit.pos.z)) walled += moveDir.x ** 2;
          }
        }
        if (dz !== 0) {
          const tryZ = unit.pos.z + dz;
          if (!overlapsSolid(grid, unit.pos.x, unit.pos.y, tryZ, radius)) {
            unit.pos.z = tryZ;
          } else if (!tryStepUp(grid, unit.pos, unit.pos.x, tryZ, radius, canStepUp, stepHeight(unit, waterLevel))) {
            unit.vel.z = 0;
            if (isWall(unit.pos.x, tryZ)) walled += moveDir.z ** 2;
          }
        }
      }
    }

    // 2. Vertical movement
    const prevY = unit.pos.y;
    const nextY = prevY + unit.vel.y * subDt;
    if (isSubmerged(unit, waterLevel)) unit.fallStartY = prevY; // water breaks the fall

    if (unit.vel.y <= 0) {
      const floorY = resolveLandingY(grid, unit.pos.x, prevY, nextY, unit.pos.z, radius);
      if (floorY !== null) {
        unit.pos.y = floorY;
        const fallDist = Math.max(0, unit.fallStartY - unit.pos.y);
        if (fallDist > landedFallDist) {
          landedFallDist = fallDist;
        }
        unit.vel.y = 0;
        unit.grounded = true;
        unit.fallStartY = unit.pos.y;
      } else {
        unit.pos.y = nextY;
        // 3. Re-check ground support slightly below feet
        const skidFall =
          !overlapsSolid(grid, unit.pos.x, unit.pos.y - GROUND_PROBE_DIST, unit.pos.z, radius) && canStepUp
            ? keepSkidOnGround(grid, unit, radius)
            : null;
        if (skidFall !== null) {
          landedFallDist = Math.max(landedFallDist, skidFall);
        } else if (
          !overlapsSolid(grid, unit.pos.x, unit.pos.y - GROUND_PROBE_DIST, unit.pos.z, radius)
        ) {
          if (unit.grounded) {
            unit.fallStartY = prevY;
          }
          unit.grounded = false;
        }
      }
    } else {
      const ceilY = resolveCeilingY(grid, unit.pos.x, prevY, nextY, unit.pos.z, radius);
      if (ceilY !== null) {
        unit.pos.y = ceilY;
        unit.vel.y = 0;
      } else {
        unit.pos.y = nextY;
      }
      unit.grounded = false;
      if (unit.pos.y > unit.fallStartY) {
        unit.fallStartY = unit.pos.y;
      }
    }

    // Check drowning / board bounds inside substep
    if (drowns(unit, waterLevel) || isOutOfBoard(unit.pos, grid)) {
      unit.hp = 0;
      unit.alive = false;
      unit.settled = true;
      unit.moveState = 'normal';
      unit.grounded = false;
      unit.vel.x = 0;
      unit.vel.y = 0;
      unit.vel.z = 0;
      return { landedFallDist, fallDamage: 0, drowned: true, jumped };
    }
  }

  // Climbing shoes: straight up a wall that stops most of the push, not one merely brushed along.
  if (moveMag > 0.01 && walled >= 0.5 * moveMag ** 2) {
    unit.vel.y = CLIMB_SPEED;
    unit.grounded = false;
    unit.fallStartY = unit.pos.y;
  }

  // Final ground support check (ensures carved ground under a stationary ball wakes it immediately)
  if (unit.grounded && !overlapsSolid(grid, unit.pos.x, unit.pos.y - GROUND_PROBE_DIST, unit.pos.z, radius)) {
    const skidFall = keepSkidOnGround(grid, unit, radius);
    if (skidFall !== null) {
      landedFallDist = Math.max(landedFallDist, skidFall);
    } else {
      unit.grounded = false;
      unit.fallStartY = unit.pos.y;
    }
  }

  // Fall damage
  let fallDamage = 0;
  const effectiveFallDist = landedFallDist * gravityScale;
  if (!unit.frozen && !wasGrounded && unit.grounded && effectiveFallDist > FALL_DAMAGE_MIN_DIST) {
    fallDamage = Math.min(
      FALL_DAMAGE_MAX,
      Math.floor((effectiveFallDist - FALL_DAMAGE_MIN_DIST) * FALL_DAMAGE_SCALE),
    );
    fallDamage = addPendingDamage(unit, fallDamage);
  }

  // Sleep / settle check
  // A grounded ball's downward speed is only gravity pressing it on the ground (on a block edge it is
  // lifted back each tick), so it must not keep the ball awake.
  const finalSpeed = Math.hypot(unit.vel.x, unit.grounded ? 0 : unit.vel.y, unit.vel.z);
  if (unit.grounded && finalSpeed < SLEEP_SPEED_THRESHOLD) {
    unit.sleepTimer += dt;
    if (unit.sleepTimer >= SLEEP_TIME_THRESHOLD) {
      unit.vel.x = 0;
      unit.vel.y = 0;
      unit.vel.z = 0;
      unit.settled = true;
      unit.moveState = 'normal';
    }
  } else {
    unit.sleepTimer = 0;
    unit.settled = false;
  }

  return { landedFallDist, fallDamage, drowned: false, jumped };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** `vel` bounced off a surface with normal `n`: damped along it, reflected by `restitution` across it. */
function reflect(vel: Vec3, n: Vec3, restitution: number): Vec3 {
  const vDotN = dot(vel, n);
  const keepN = vDotN < 0 ? -restitution : 0;
  return {
    x: (vel.x - vDotN * n.x) * PROJECTILE_TANGENTIAL_DAMP + vDotN * n.x * keepN,
    y: (vel.y - vDotN * n.y) * PROJECTILE_TANGENTIAL_DAMP + vDotN * n.y * keepN,
    z: (vel.z - vDotN * n.z) * PROJECTILE_TANGENTIAL_DAMP + vDotN * n.z * keepN,
  };
}

function voxelKey(grid: VoxelGrid, v: Vec3): number {
  return (v.y * grid.sizeZ + v.z) * grid.sizeX + v.x;
}

/**
 * Probes under a rolling projectile and moves its contact to the block found there (a new block gets
 * a fresh normal; the same block keeps its cached one). Returns the gap to that ground, or Infinity
 * once no rollable ground is in reach.
 */
function groundGap(grid: VoxelGrid, proj: ProjectileState): number {
  const n = proj.contactNormal;
  if (!n) return Infinity;
  const probe = raycastVoxels(grid, proj.pos, { x: -n.x, y: -n.y, z: -n.z }, PROJECTILE_ROLL_PROBE);
  if (!probe.hit) return Infinity;
  const key = voxelKey(grid, probe.voxel);
  if (key !== proj.contactVoxel) {
    const next = estimateSurfaceNormal(grid, probe.point, probe.normal);
    if (next.y < PROJECTILE_ROLL_MIN_NY) return Infinity;
    proj.contactVoxel = key;
    proj.contactNormal = next;
  }
  return probe.distance;
}

/**
 * Rolling on ground `n`: friction slows it and, while `touching`, velocity stays in the ground's plane
 * (so gravity acts along the slope). Over a gap, gravity pulls it down onto the ground.
 */
function roll(vel: Vec3, n: Vec3, gravity: number, dt: number, touching: boolean): void {
  if (touching) {
    const vDotN = dot(vel, n);
    vel.x -= vDotN * n.x;
    vel.y -= vDotN * n.y;
    vel.z -= vDotN * n.z;
  }
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  const slow = (PROJECTILE_ROLL_FRICTION * gravity * n.y + PROJECTILE_ROLL_DRAG * speed) * dt;
  const keep = speed > slow ? 1 - slow / speed : 0;
  vel.x *= keep;
  vel.y *= keep;
  vel.z *= keep;
}

/**
 * A projectile rolling into a 1-block staircase riser (face `f`, slope `n`) with `rise` left to its
 * top: if the slope leans out enough and the roll has the energy, returns its velocity once on top
 * (along the slope, slowed by the climb). Null means the riser is a wall.
 */
function climbRiser(vel: Vec3, n: Vec3, f: Vec3, rise: number, gravity: number): Vec3 | null {
  if (dot(n, f) < PROJECTILE_RISER_MIN_LEAN) return null;
  const vDotN = Math.min(0, dot(vel, n));
  const along = { x: vel.x - vDotN * n.x, y: vel.y - vDotN * n.y, z: vel.z - vDotN * n.z };
  const speedSq = dot(along, along);
  const climbSq = 2 * gravity * rise;
  if (speedSq <= climbSq) return null;
  const keep = Math.sqrt(1 - climbSq / speedSq);
  return { x: along.x * keep, y: along.y * keep, z: along.z * keep };
}

/** Carries `pos` the rest (`dist`) of a move along `dir` that hit face `f`, within that face's plane. */
function slideAlongFace(grid: VoxelGrid, pos: Vec3, dir: Vec3, dist: number, f: Vec3): void {
  const along = dot(dir, f);
  const sx = dir.x - along * f.x;
  const sy = dir.y - along * f.y;
  const sz = dir.z - along * f.z;
  const len = Math.hypot(sx, sy, sz);
  const d = dist * len;
  if (d <= 1e-9) return;
  const slideDir = { x: sx / len, y: sy / len, z: sz / len };
  const hit = raycastVoxels(grid, pos, slideDir, d);
  if (hit.hit) {
    pos.x = hit.point.x + hit.normal.x * PROJECTILE_BOUNCE_NUDGE;
    pos.y = hit.point.y + hit.normal.y * PROJECTILE_BOUNCE_NUDGE;
    pos.z = hit.point.z + hit.normal.z * PROJECTILE_BOUNCE_NUDGE;
  } else {
    pos.x += slideDir.x * d;
    pos.y += slideDir.y * d;
    pos.z += slideDir.z * d;
  }
}

/** How flat and how fast a shot must meet the water to skip, what it keeps, and how often. */
export const MAX_SKIPS = 4;
const SKIP_MAX_SINE = 0.5; // 30 degrees
const SKIP_MIN_SPEED = 18;
const SKIP_KEEPS_FORWARD = 0.85;
const SKIP_KEEPS_BOUNCE = 0.65;

function canSkip(proj: ProjectileState): boolean {
  if (proj.skips === undefined || proj.skips >= MAX_SKIPS) return false;
  const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
  return speed >= SKIP_MIN_SPEED && -proj.vel.y <= SKIP_MAX_SINE * speed;
}

/** Blocks per second a Depth Charge sinks. */
const SINK_SPEED = 4;
/** How fast a thrown Depth Charge loses its speed in the water, per second. */
const CHARGE_BLEND = 3;
/** How fast a Torpedo levels out: at 45 degrees from a low shore it just reaches the bottom of a deep sea. */
const TORPEDO_BLEND = 1.7;

/**
 * A Torpedo or Depth Charge below the surface: no weight, no wind. The Depth Charge slows to a steady sink.
 * A Torpedo fired down there (`gravityScale` 0) runs straight; one that fell in levels out. Neither leaves
 * the water: a Torpedo that reaches the surface runs on just below it.
 */
export function runUnderWater(
  proj: Pick<ProjectileState, 'weaponId' | 'pos' | 'vel' | 'gravityScale'>,
  waterLevel: number,
  dt: number,
): void {
  const { vel } = proj;
  if (proj.weaponId === 'depth_charge') {
    const keep = Math.exp(-CHARGE_BLEND * dt);
    proj.vel = { x: vel.x * keep, y: -SINK_SPEED + (vel.y + SINK_SPEED) * keep, z: vel.z * keep };
    return;
  }
  const surfaced = vel.y > 0 && proj.pos.y + vel.y * dt > waterLevel - 0.4;
  if (proj.gravityScale === 0 && !surfaced) return;
  const keep = surfaced ? 0 : Math.exp(-TORPEDO_BLEND * dt);
  const run = TORPEDO_SPEED / Math.max(1e-6, Math.hypot(vel.x, vel.z));
  proj.vel = {
    x: vel.x * (run + (1 - run) * keep),
    y: vel.y * keep,
    z: vel.z * (run + (1 - run) * keep),
  };
}

/**
 * One tick of projectile flight. Bouncing projectiles bounce off the smoothed ground normal and,
 * once a bounce leaves too little speed, roll along the ground (`rolling`); `bounced` is true only
 * for real bounces, with `normal` the face last bounced off. A hit reports the face hit in `normal`.
 */
export function stepProjectile(
  grid: VoxelGrid,
  units: readonly UnitState[],
  proj: ProjectileState,
  wind: { x: number; z: number },
  waterLevel: number,
  dt: number,
): {
  hit: boolean;
  hitPoint?: Vec3;
  hitVoxel?: Vec3;
  normal?: Vec3;
  bounced: boolean;
  drowned: boolean;
  hitUnitId?: string;
} {
  proj.age += dt;
  proj.fuse -= dt;

  // Leaving the ground ends rolling.
  let gap = Infinity;
  if (proj.rolling) {
    gap = groundGap(grid, proj);
    if (gap === Infinity) proj.rolling = false;
  }

  // Gravity & wind
  const gravity = GRAVITY * (proj.gravityScale ?? 1);
  const seaShot = proj.weaponId === 'torpedo' || proj.weaponId === 'depth_charge';
  if (seaShot && proj.pos.y < waterLevel) {
    runUnderWater(proj, waterLevel, dt);
  } else {
    proj.vel.y -= gravity * dt;
    proj.vel.x += wind.x * proj.windFactor * dt;
    proj.vel.z += wind.z * proj.windFactor * dt;
  }
  if (seaShot) waterLevel = -Infinity; // the water does not stop it
  holdOnPlane(grid, proj.pos, proj.vel);
  if (proj.rolling && proj.contactNormal) {
    roll(proj.vel, proj.contactNormal, gravity, dt, gap <= PROJECTILE_ROLL_TOUCH);
  }

  // A Depth Charge starts right under the ball that lets it go.
  const ignoreUnitId = proj.age < PROJECTILE_OWNER_GRACE_SECONDS || proj.weaponId === 'depth_charge' ? proj.ownerId : undefined;
  const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
  const steps = Math.max(1, Math.ceil((speed * dt) / MAX_SUBSTEP_DIST));
  const subDt = dt / steps;

  let bounced = false;
  let bounceNormal: Vec3 | undefined;

  for (let s = 0; s < steps; s++) {
    if (proj.pos.y < waterLevel || isOutOfBoard(proj.pos, grid)) {
      return { hit: false, bounced, drowned: true };
    }

    const stepDx = proj.vel.x * subDt;
    const stepDy = proj.vel.y * subDt;
    const stepDz = proj.vel.z * subDt;
    const segLen = Math.hypot(stepDx, stepDy, stepDz);

    if (segLen <= 1e-9) {
      continue;
    }

    const dir: Vec3 = {
      x: stepDx / segLen,
      y: stepDy / segLen,
      z: stepDz / segLen,
    };

    const voxelHit = raycastVoxels(grid, proj.pos, dir, segLen);
    const unitHit = raycastUnits(units, proj.pos, dir, segLen, ignoreUnitId);

    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

    // Meets the water before any land or ball: skips off it like a flat stone.
    const toWater = stepDy < 0 ? ((proj.pos.y - waterLevel) / -stepDy) * segLen : Infinity;
    const toHit = Math.min(unitHit?.distance ?? Infinity, voxelHit.hit ? voxelHit.distance : Infinity);
    // Land level with the sea is as far away as the water: it counts as land, whatever the rounding says.
    if (toWater <= segLen && toWater < toHit - 1e-6 && canSkip(proj) && overBoard(grid, proj.pos)) {
      proj.pos = { x: proj.pos.x + dir.x * toWater, y: waterLevel, z: proj.pos.z + dir.z * toWater };
      proj.vel.x *= SKIP_KEEPS_FORWARD;
      proj.vel.y *= -SKIP_KEEPS_BOUNCE;
      proj.vel.z *= SKIP_KEEPS_FORWARD;
      proj.skips!++;
      proj.rolling = false;
      continue;
    }

    if (hitUnitFirst && unitHit) {
      if (unitHit.point.y < waterLevel) {
        proj.pos = { ...unitHit.point };
        return { hit: false, bounced, drowned: true };
      }
      proj.pos = { ...unitHit.point };
      if (proj.rolling) proj.rolling = false;
      return {
        hit: true,
        hitPoint: unitHit.point,
        hitUnitId: unitHit.unit.id,
        bounced: false,
        drowned: false,
      };
    }

    if (voxelHit.hit) {
      if (voxelHit.point.y < waterLevel) {
        proj.pos = { ...voxelHit.point };
        return { hit: false, bounced, drowned: true };
      }

      if (proj.bounces) {
        const f = voxelHit.normal;
        const v = voxelHit.voxel;
        const key = voxelKey(grid, v);
        let n =
          proj.rolling && proj.contactVoxel === key && proj.contactNormal
            ? proj.contactNormal
            : estimateSurfaceNormal(grid, voxelHit.point, f);
        const restitution = proj.bounceRestitution ?? DEFAULT_BOUNCE_RESTITUTION;
        let vDotN = dot(proj.vel, n);
        if (f.y === 0 && n.y >= PROJECTILE_ROLL_MIN_NY && -vDotN * restitution < PROJECTILE_ROLL_SPEED) {
          // Rolling into a staircase riser: roll up onto it if we can, otherwise it is a wall.
          const top = {
            x: voxelHit.point.x + f.x * PROJECTILE_BOUNCE_NUDGE,
            y: v.y + 1 + PROJECTILE_BOUNCE_NUDGE,
            z: voxelHit.point.z + f.z * PROJECTILE_BOUNCE_NUDGE,
          };
          const onTop = grid.isSolid(top.x, top.y, top.z)
            ? null
            : climbRiser(proj.vel, n, f, top.y - voxelHit.point.y, gravity);
          if (onTop) {
            proj.vel.x = onTop.x;
            proj.vel.y = onTop.y;
            proj.vel.z = onTop.z;
            proj.pos = top;
            proj.rolling = true;
            proj.contactVoxel = key;
            proj.contactNormal = n;
            continue;
          }
          n = f;
          vDotN = dot(proj.vel, n);
        }

        proj.pos = {
          x: voxelHit.point.x + f.x * PROJECTILE_BOUNCE_NUDGE,
          y: voxelHit.point.y + f.y * PROJECTILE_BOUNCE_NUDGE,
          z: voxelHit.point.z + f.z * PROJECTILE_BOUNCE_NUDGE,
        };

        const gentle = -vDotN * restitution < PROJECTILE_ROLL_SPEED;
        if (gentle && n.y >= PROJECTILE_ROLL_MIN_NY) {
          // Too little bounce left: stay on the ground and roll along it.
          if (vDotN < 0) {
            proj.vel.x -= vDotN * n.x;
            proj.vel.y -= vDotN * n.y;
            proj.vel.z -= vDotN * n.z;
          }
          proj.rolling = true;
          proj.contactVoxel = key;
          proj.contactNormal = n;
          slideAlongFace(grid, proj.pos, dir, segLen - voxelHit.distance, f);
        } else if (gentle && proj.rolling) {
          // Rolled gently into a wall: stop against it, still on the ground.
          if (vDotN < 0) {
            proj.vel.x -= vDotN * n.x;
            proj.vel.y -= vDotN * n.y;
            proj.vel.z -= vDotN * n.z;
          }
          slideAlongFace(grid, proj.pos, dir, segLen - voxelHit.distance, f);
        } else {
          // Reflect on the slope only if that still leaves through the face that was hit.
          let out = reflect(proj.vel, n, restitution);
          if (dot(out, f) <= 0) out = reflect(proj.vel, f, restitution);
          proj.vel.x = out.x;
          proj.vel.y = out.y;
          proj.vel.z = out.z;
          proj.rolling = false;
          bounced = true;
          bounceNormal = f;
        }

        if (proj.pos.y < waterLevel || isOutOfBoard(proj.pos, grid)) {
          return { hit: false, bounced, drowned: true };
        }
        continue;
      }

      proj.pos = { ...voxelHit.point };
      return {
        hit: true,
        hitPoint: voxelHit.point,
        hitVoxel: voxelHit.voxel,
        normal: voxelHit.normal,
        bounced: false,
        drowned: false,
      };
    }

    proj.pos.x += stepDx;
    proj.pos.y += stepDy;
    proj.pos.z += stepDz;

    if (proj.pos.y < waterLevel || isOutOfBoard(proj.pos, grid)) {
      return { hit: false, bounced, drowned: true };
    }
  }

  return { hit: false, bounced, normal: bounceNormal, drowned: false };
}

export function stepFallingObject(
  grid: VoxelGrid,
  pos: Vec3,
  vel: Vec3,
  radius: number,
  waterLevel: number,
  dt: number,
): { grounded: boolean; drowned: boolean } {
  holdOnPlane(grid, pos, vel);
  if (pos.y < waterLevel || isOutOfBoard(pos, grid)) {
    return { grounded: false, drowned: true };
  }

  vel.y -= GRAVITY * dt;

  const speed = Math.hypot(vel.x, vel.y, vel.z);
  const steps = Math.max(1, Math.ceil((speed * dt) / MAX_SUBSTEP_DIST));
  const subDt = dt / steps;

  let grounded = false;

  for (let s = 0; s < steps; s++) {
    // Horizontal movement
    const dx = vel.x * subDt;
    const dz = vel.z * subDt;
    if (dx !== 0) {
      const tryX = pos.x + dx;
      if (!overlapsSolid(grid, tryX, pos.y, pos.z, radius)) {
        pos.x = tryX;
      } else {
        vel.x = 0;
      }
    }
    if (dz !== 0) {
      const tryZ = pos.z + dz;
      if (!overlapsSolid(grid, pos.x, pos.y, tryZ, radius)) {
        pos.z = tryZ;
      } else {
        vel.z = 0;
      }
    }

    // Vertical movement
    const prevY = pos.y;
    const nextY = prevY + vel.y * subDt;

    if (vel.y <= 0) {
      const floorY = resolveLandingY(grid, pos.x, prevY, nextY, pos.z, radius);
      if (floorY !== null) {
        pos.y = floorY;
        vel.y = 0;
        grounded = true;
      } else {
        pos.y = nextY;
        grounded = overlapsSolid(grid, pos.x, pos.y - GROUND_PROBE_DIST, pos.z, radius);
      }
    } else {
      const ceilY = resolveCeilingY(grid, pos.x, prevY, nextY, pos.z, radius);
      if (ceilY !== null) {
        pos.y = ceilY;
        vel.y = 0;
      } else {
        pos.y = nextY;
      }
      grounded = false;
    }

    if (pos.y < waterLevel || isOutOfBoard(pos, grid)) {
      return { grounded: false, drowned: true };
    }
  }

  if (grounded) {
    const damp = Math.exp(-12 * dt);
    vel.x *= damp;
    vel.z *= damp;
  }

  return { grounded, drowned: false };
}
