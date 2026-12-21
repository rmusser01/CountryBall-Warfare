import type { UnitState, Vec3 } from '../game/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { distanceToUnitCapsule } from './VoxelRaycast';

const UPWARD_KNOCKBACK_BIAS = 0.45;
const MIN_EXPLOSION_DAMAGE = 5;
const DAMAGE_FALLOFF_FACTOR = 0.85;
const KNOCKBACK_FALLOFF_FACTOR = 0.65;
const DAMAGE_RADIUS_SCALE = 1.35;
const DAMAGE_RADIUS_BONUS = 0.75;

/**
 * Computes the splash damage & knockback radius matching the visual charred crater
 * and fireball blast envelope (wider than the solid voxel carve radius).
 */
export function getExplosionDamageRadius(carveRadius: number): number {
  return carveRadius > 0 ? carveRadius * DAMAGE_RADIUS_SCALE + DAMAGE_RADIUS_BONUS : 0;
}

export interface ExplosionHit {
  unitId: string;
  /** HP actually removed (capped at the unit's remaining HP). */
  damage: number;
  killed: boolean;
}

export interface ExplosionOptions {
  /** Optional predicate protecting specific voxels from crater carving/charring/pruning. */
  isProtectedVoxel?: (x: number, y: number, z: number) => boolean;
  /** Optional per-unit incoming damage multiplier evaluated BEFORE crater carving (e.g. Bunker shelter). */
  getDamageMultiplier?: (unit: UnitState) => number;
}

/**
 * Carves a spherical voxel crater, applies radial falloff damage against unit capsules
 * across the blast envelope (`getExplosionDamageRadius`), and launches affected units
 * with a +0.45 upward vertical knockback bias.
 *
 * When `remainingDamage` contains a unit's id, that unit's damage is clamped to its remaining
 * budget (no minimum-damage floor) and the budget is decremented; knockback still applies.
 */
export function applyExplosion(
  grid: VoxelGrid,
  units: UnitState[],
  center: Vec3,
  radius: number,
  maxDamage: number,
  knockbackStrength: number,
  remainingDamage?: Record<string, number>,
  options?: ExplosionOptions,
): { carvedCount: number; rubble: Vec3[]; hits: ExplosionHit[] } {
  if (radius <= 0) {
    return { carvedCount: 0, rubble: [], hits: [] };
  }

  // Evaluate shelter multipliers BEFORE carving so an intact Bunker roof absorbs the blast that hits it
  const preCarveMults = options?.getDamageMultiplier
    ? new Map<string, number>(
        units
          .filter((u) => u.alive && !u.frozen)
          .map((u) => [u.id, options.getDamageMultiplier!(u)]),
      )
    : null;

  const { carvedCount, rubble } = grid.carveCrater(center, radius, options?.isProtectedVoxel);
  const damageRadius = getExplosionDamageRadius(radius);
  const hits: ExplosionHit[] = [];

  for (const unit of units) {
    if (!unit.alive || unit.frozen) continue;

    const dist = distanceToUnitCapsule(center, unit);
    if (dist > damageRadius) continue;

    const falloffRatio = dist / damageRadius;
    let damage =
      maxDamage > 0
        ? Math.max(MIN_EXPLOSION_DAMAGE, Math.round(maxDamage * (1 - DAMAGE_FALLOFF_FACTOR * falloffRatio)))
        : 0;
    if (damage > 0 && preCarveMults) {
      const shelterMult = preCarveMults.get(unit.id) ?? 1;
      if (shelterMult !== 1) {
        damage = Math.max(1, Math.round(damage * shelterMult));
      }
    }
    if (remainingDamage && unit.id in remainingDamage) {
      damage = Math.min(damage, Math.max(0, remainingDamage[unit.id]));
      remainingDamage[unit.id] -= damage;
    }

    // Report only the HP actually removed (the budget above keeps the requested amount).
    damage = Math.min(damage, unit.hp);
    unit.hp -= damage;
    const killed = unit.hp === 0;
    if (killed) {
      unit.alive = false;
    }

    const rx = unit.pos.x - center.x;
    const ry = unit.pos.y - center.y;
    const rz = unit.pos.z - center.z;
    const rLen = Math.hypot(rx, ry, rz);

    let kx = rLen > 1e-6 ? rx / rLen : 0;
    let ky = (rLen > 1e-6 ? ry / rLen : 0) + UPWARD_KNOCKBACK_BIAS;
    let kz = rLen > 1e-6 ? rz / rLen : 0;

    const kLen = Math.hypot(kx, ky, kz);
    if (kLen > 1e-6) {
      kx /= kLen;
      ky /= kLen;
      kz /= kLen;
    } else {
      kx = 0;
      ky = 1;
      kz = 0;
    }

    const kbMag = (1 - KNOCKBACK_FALLOFF_FACTOR * falloffRatio) * knockbackStrength;
    unit.vel.x += kx * kbMag;
    unit.vel.y += ky * kbMag;
    unit.vel.z += kz * kbMag;

    unit.grounded = false;
    unit.settled = false;
    unit.sleepTimer = 0;
    unit.fallStartY = unit.pos.y;

    hits.push({ unitId: unit.id, damage, killed });
  }

  return { carvedCount, rubble, hits };
}
