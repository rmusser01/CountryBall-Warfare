import {
  GRID_X,
  GRID_Z,
  isUnderWaterline,
  UNIT_COLLISION_RADIUS,
  type ProjectileState,
  type UnitState,
  type Vec3,
} from '../game/Types';
import { holdOnPlane } from '../game/StripPlane';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { raycastUnits, raycastVoxels } from './VoxelRaycast';

export const GRAVITY = 32;
export const MOVE_SPEED = 9.5;
export const JUMP_SPEED = 13.5;
export const BOARD_OUT_MARGIN = 12;

const MAX_SUBSTEP_DIST = 0.35;
const OVERLAP_EPS = 1e-3;
const GROUND_PROBE_DIST = 0.08;
const NEAR_GROUND_PROBE_DIST = 0.15;
const STEP_UP_MAX_HEIGHT = 1.15;
const SLEEP_SPEED_THRESHOLD = 0.08;
const SLEEP_TIME_THRESHOLD = 0.25;
const FALL_DAMAGE_MIN_DIST = 9;
const FALL_DAMAGE_SCALE = 2.5;
const FALL_DAMAGE_MAX = 35;
const PROJECTILE_OWNER_GRACE_SECONDS = 0.15;
const PROJECTILE_BOUNCE_NUDGE = 0.08;
const PROJECTILE_TANGENTIAL_DAMP = 0.82;
const DEFAULT_BOUNCE_RESTITUTION = 0.55;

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

function overlapsSolid(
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
  if (fullTopY - pos.y > STEP_UP_MAX_HEIGHT || fullTopY <= pos.y) {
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

export function stepUnitMovement(
  grid: VoxelGrid,
  unit: UnitState,
  moveDir: { x: number; z: number },
  jump: boolean,
  waterLevel: number,
  dt: number,
  gravityScale = 1.0,
): { landedFallDist: number; fallDamage: number; drowned: boolean; jumped: boolean } {
  if (!unit.alive) {
    return { landedFallDist: 0, fallDamage: 0, drowned: false, jumped: false };
  }

  const radius = UNIT_COLLISION_RADIUS;
  const wasGrounded = unit.grounded;
  let jumped = false;

  // Horizontal movement control
  const moveMag = Math.hypot(moveDir.x, moveDir.z);
  if (unit.grounded) {
    if (moveMag > 0.01) {
      const targetVx = (moveDir.x / moveMag) * MOVE_SPEED;
      const targetVz = (moveDir.z / moveMag) * MOVE_SPEED;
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
  } else if (moveMag > 0.01) {
    const targetVx = (moveDir.x / moveMag) * MOVE_SPEED;
    const targetVz = (moveDir.z / moveMag) * MOVE_SPEED;
    const airBlend = Math.min(1, 3 * dt);
    unit.vel.x += (targetVx - unit.vel.x) * airBlend;
    unit.vel.z += (targetVz - unit.vel.z) * airBlend;
  }

  // Jump
  if (jump && unit.grounded) {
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

  for (let s = 0; s < steps; s++) {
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
      } else if (!tryStepUp(grid, unit.pos, nextX, nextZ, radius, canStepUp)) {
        // Resolve X and Z independently (wall slide)
        if (dx !== 0) {
          const tryX = unit.pos.x + dx;
          if (!overlapsSolid(grid, tryX, unit.pos.y, unit.pos.z, radius)) {
            unit.pos.x = tryX;
          } else if (!tryStepUp(grid, unit.pos, tryX, unit.pos.z, radius, canStepUp)) {
            unit.vel.x = 0;
          }
        }
        if (dz !== 0) {
          const tryZ = unit.pos.z + dz;
          if (!overlapsSolid(grid, unit.pos.x, unit.pos.y, tryZ, radius)) {
            unit.pos.z = tryZ;
          } else if (!tryStepUp(grid, unit.pos, unit.pos.x, tryZ, radius, canStepUp)) {
            unit.vel.z = 0;
          }
        }
      }
    }

    // 2. Vertical movement
    const prevY = unit.pos.y;
    const nextY = prevY + unit.vel.y * subDt;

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
        if (!overlapsSolid(grid, unit.pos.x, unit.pos.y - GROUND_PROBE_DIST, unit.pos.z, radius)) {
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
    if (isUnderWaterline(unit.pos, waterLevel) || isOutOfBoard(unit.pos, grid)) {
      unit.hp = 0;
      unit.alive = false;
      unit.settled = true;
      unit.grounded = false;
      unit.vel.x = 0;
      unit.vel.y = 0;
      unit.vel.z = 0;
      return { landedFallDist, fallDamage: 0, drowned: true, jumped };
    }
  }

  // Final ground support check (ensures carved ground under a stationary ball wakes it immediately)
  if (unit.grounded && !overlapsSolid(grid, unit.pos.x, unit.pos.y - GROUND_PROBE_DIST, unit.pos.z, radius)) {
    unit.grounded = false;
    unit.fallStartY = unit.pos.y;
  }

  // Fall damage
  let fallDamage = 0;
  const effectiveFallDist = landedFallDist * gravityScale;
  if (!unit.frozen && !wasGrounded && unit.grounded && effectiveFallDist > FALL_DAMAGE_MIN_DIST) {
    fallDamage = Math.min(
      FALL_DAMAGE_MAX,
      Math.floor((effectiveFallDist - FALL_DAMAGE_MIN_DIST) * FALL_DAMAGE_SCALE),
    );
    fallDamage = Math.min(fallDamage, unit.hp);
    unit.hp -= fallDamage;
    if (unit.hp === 0) {
      unit.alive = false;
    }
  }

  // Sleep / settle check
  const finalSpeed = Math.hypot(unit.vel.x, unit.vel.y, unit.vel.z);
  if (unit.grounded && finalSpeed < SLEEP_SPEED_THRESHOLD) {
    unit.sleepTimer += dt;
    if (unit.sleepTimer >= SLEEP_TIME_THRESHOLD) {
      unit.vel.x = 0;
      unit.vel.y = 0;
      unit.vel.z = 0;
      unit.settled = true;
    }
  } else {
    unit.sleepTimer = 0;
    unit.settled = false;
  }

  return { landedFallDist, fallDamage, drowned: false, jumped };
}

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

  // Gravity & wind
  const gravScale = proj.gravityScale ?? 1;
  proj.vel.y -= GRAVITY * gravScale * dt;
  proj.vel.x += wind.x * proj.windFactor * dt;
  proj.vel.z += wind.z * proj.windFactor * dt;
  holdOnPlane(grid, proj.pos, proj.vel);

  const ignoreUnitId = proj.age < PROJECTILE_OWNER_GRACE_SECONDS ? proj.ownerId : undefined;
  const speed = Math.hypot(proj.vel.x, proj.vel.y, proj.vel.z);
  const steps = Math.max(1, Math.ceil((speed * dt) / MAX_SUBSTEP_DIST));
  const subDt = dt / steps;

  let bounced = false;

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

    if (hitUnitFirst && unitHit) {
      if (unitHit.point.y < waterLevel) {
        proj.pos = { ...unitHit.point };
        return { hit: false, bounced, drowned: true };
      }
      proj.pos = { ...unitHit.point };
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
        const n = voxelHit.normal;
        const vDotN = proj.vel.x * n.x + proj.vel.y * n.y + proj.vel.z * n.z;
        const restitution = proj.bounceRestitution ?? DEFAULT_BOUNCE_RESTITUTION;

        const vnX = vDotN * n.x;
        const vnY = vDotN * n.y;
        const vnZ = vDotN * n.z;

        const vtX = proj.vel.x - vnX;
        const vtY = proj.vel.y - vnY;
        const vtZ = proj.vel.z - vnZ;

        if (vDotN < 0) {
          proj.vel.x = vtX * PROJECTILE_TANGENTIAL_DAMP - vnX * restitution;
          proj.vel.y = vtY * PROJECTILE_TANGENTIAL_DAMP - vnY * restitution;
          proj.vel.z = vtZ * PROJECTILE_TANGENTIAL_DAMP - vnZ * restitution;
        } else {
          proj.vel.x = vtX * PROJECTILE_TANGENTIAL_DAMP;
          proj.vel.y = vtY * PROJECTILE_TANGENTIAL_DAMP;
          proj.vel.z = vtZ * PROJECTILE_TANGENTIAL_DAMP;
        }

        proj.pos = {
          x: voxelHit.point.x + n.x * PROJECTILE_BOUNCE_NUDGE,
          y: voxelHit.point.y + n.y * PROJECTILE_BOUNCE_NUDGE,
          z: voxelHit.point.z + n.z * PROJECTILE_BOUNCE_NUDGE,
        };
        bounced = true;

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

  return { hit: false, bounced, drowned: false };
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
