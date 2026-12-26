// What the computer player makes of the enemies it can see, and of using a melee weapon or a gun on
// one of them or on a Forts building.
import type { MatchEngine } from '../game/MatchEngine';
import { AIM_PITCH_MAX, aimPitchMinFor, type FortBuildingState, type UnitState, type Vec3 } from '../game/Types';
import { WEAPONS } from '../game/Weapons';
import { getExplosionDamageRadius } from '../physics/Explosion';
import { distanceToUnitCapsule, raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import { hasRoofOverhead } from '../voxel/VoxelGrid';
import { clamp, distance3, getAimDirection } from '../core/math';
import type { Candidate, ScoredEnemy, ScoredBuilding } from './PlanTypes';
import {
  PROBE_RISE,
  groundYAt,
  getUnitFloorY,
  isTileDryAndSafe,
  hasCliffOrWaterNear,
  hasCliffOrWaterInDir,
} from './Terrain';
import { distancePointToFortBounds, isVoxelInFortBounds } from './FortActions';
import { FORT_BUILDING_DAMAGE_WEIGHT, FORT_EXPLOSION_REACH_MULT } from './Rollouts';

const BAT_RANGE = 4.4;
const BAT_CONE_DOT = 0.1;
const AXE_RANGE = 2.7;
const AXE_CONE_DOT = 0.1;
const AXE_NEAR_DIST = 1.2;
export const POKE_RANGE = 2.6;
const POKE_CONE_DOT = 0.15;
const POKE_NEAR_DIST = 1.2;
export const UPPERCUT_RANGE_HORIZ = 2.8;
const UPPERCUT_NEAR_DIST = 1.6;
export const UPPERCUT_DY_MIN = -1.5;
export const UPPERCUT_DY_MAX = 2.2;
const UPPERCUT_CONE_DOT = 0.05;
export const SHOTGUN_LOS_DIST = 40;
export const SMG_LOS_DIST = 45;
const SNIPER_RANGE = 105;

function findNearestMeleeTarget(
  engine: MatchEngine,
  active: UnitState,
  aimYaw: number,
  maxDist: number,
  minDot: number,
  nearDist: number,
): UnitState | null {
  const fwdX = Math.sin(aimYaw);
  const fwdZ = Math.cos(aimYaw);
  let best: UnitState | null = null;
  let bestDist = maxDist;

  for (const target of engine.units) {
    if (!target.alive || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > bestDist) continue;

    if (dist > nearDist) {
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dot < minDot) continue;
    }

    best = target;
    bestDist = dist;
  }

  return best;
}

export function scoreEnemies(engine: MatchEngine, active: UnitState): ScoredEnemy[] {
  const scored: ScoredEnemy[] = [];

  for (const enemy of engine.units) {
    if (!enemy.alive || enemy.frozen || enemy.teamIndex === active.teamIndex) continue;
    if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, enemy)) {
      continue;
    }

    let priority = 50 + (150 - enemy.hp) * 0.4;

    if (hasCliffOrWaterNear(engine, enemy.pos, 5)) {
      priority += 25;
    }

    for (const other of engine.units) {
      if (!other.alive || other.frozen || other.id === enemy.id) continue;
      const dist = distance3(enemy.pos, other.pos);
      if (dist <= 6) {
        if (other.teamIndex !== active.teamIndex) {
          if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, other)) {
            continue;
          }
          priority += 20;
        } else {
          priority -= 35;
        }
      }
    }

    scored.push({ unit: enemy, priority });
  }

  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, 3);
}

export function scoreBattleAxeCandidate(
  engine: MatchEngine,
  active: UnitState,
  aimYaw: number,
): number {
  const target = findNearestMeleeTarget(
    engine,
    active,
    aimYaw,
    AXE_RANGE,
    AXE_CONE_DOT,
    AXE_NEAR_DIST,
  );
  if (!target || target.frozen || target.teamIndex === active.teamIndex) {
    return 0;
  }
  if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
    return 0;
  }

  const dmg = Math.max(1, Math.floor(target.hp / 2));
  let score = dmg;
  if (target.hp >= 65) {
    score += 10;
  }
  if (dmg >= target.hp) {
    score += 30;
  }
  if (hasCliffOrWaterInDir(engine, target.pos, Math.sin(aimYaw), Math.cos(aimYaw), 4)) {
    score += 12;
  }
  return score - 2;
}

export function scorePokeCandidate(
  engine: MatchEngine,
  active: UnitState,
  aimYaw: number,
): number {
  const target = findNearestMeleeTarget(
    engine,
    active,
    aimYaw,
    POKE_RANGE,
    POKE_CONE_DOT,
    POKE_NEAR_DIST,
  );
  if (!target || target.frozen || target.teamIndex === active.teamIndex) {
    return 0;
  }
  if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
    return 0;
  }

  const fwdX = Math.sin(aimYaw);
  const fwdZ = Math.cos(aimYaw);
  const targetFloor = getUnitFloorY(engine, target.pos);
  let hasWaterDrop = false;
  let hasCliffDrop = false;

  for (const d of [2.5, 3.5, 4.5]) {
    const px = target.pos.x + fwdX * d;
    const pz = target.pos.z + fwdZ * d;
    const offZ = !engine.grid.strip && (pz < 1 || pz >= engine.grid.sizeZ - 1);
    if (px < 1 || px >= engine.grid.sizeX - 1 || offZ) {
      hasWaterDrop = true;
      break;
    }
    const surfaceY = groundYAt(engine, px, pz, targetFloor + PROBE_RISE);
    if (surfaceY < 0 || surfaceY <= engine.waterLevel) {
      hasWaterDrop = true;
      break;
    }
    if (surfaceY < target.pos.y - 3) {
      hasCliffDrop = true;
    }
  }

  if (hasWaterDrop) return 82;
  if (hasCliffDrop) return 62;
  return 0;
}

export function scoreUppercutCandidate(
  engine: MatchEngine,
  active: UnitState,
  aimYaw: number,
): number {
  const fwdX = Math.sin(aimYaw);
  const fwdZ = Math.cos(aimYaw);
  const refFloor = getUnitFloorY(engine, active.pos);

  // Do not uppercut if the forward self-leap would drop active unit off a cliff/into water
  if (!isTileDryAndSafe(engine, active.pos.x + fwdX * 3.0, active.pos.z + fwdZ * 3.0, refFloor)) {
    return 0;
  }

  const def = WEAPONS.uppercut;
  let score = 0;

  for (const target of engine.units) {
    if (!target.alive || target.frozen || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > UPPERCUT_RANGE_HORIZ) continue;
    if (dy < UPPERCUT_DY_MIN || dy > UPPERCUT_DY_MAX) continue;

    if (horizDist > UPPERCUT_NEAR_DIST) {
      const dot = (dx * fwdX + dz * fwdZ) / horizDist;
      if (dot < UPPERCUT_CONE_DOT) continue;
    }

    if (target.teamIndex !== active.teamIndex) {
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
        continue;
      }
      score += def.maxDamage;
      if (target.hp <= def.maxDamage) {
        score += 30;
      }
      if (!hasRoofOverhead(engine.grid, target.pos)) {
        score += 8;
      }
      if (hasCliffOrWaterInDir(engine, target.pos, fwdX, fwdZ, 5)) {
        score += 38;
      } else if (hasCliffOrWaterNear(engine, target.pos, 5)) {
        score += 22;
      }
    } else {
      score -= 55;
    }
  }

  return score;
}

export function scoreBatCandidate(
  engine: MatchEngine,
  active: UnitState,
  aimYaw: number,
  aimPitch: number,
): number {
  const aimDir = getAimDirection(aimYaw, aimPitch);
  let score = 0;

  for (const target of engine.units) {
    if (!target.alive || target.frozen || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > BAT_RANGE) continue;

    if (dist > 1e-6) {
      const dot = (dx * aimDir.x + dy * aimDir.y + dz * aimDir.z) / dist;
      if (dot <= BAT_CONE_DOT) continue;
    }

    if (target.teamIndex !== active.teamIndex) {
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, target)) {
        continue;
      }
      score += WEAPONS.bat.maxDamage;
      if (target.hp <= WEAPONS.bat.maxDamage) {
        score += 30;
      }
      if (hasCliffOrWaterInDir(engine, target.pos, aimDir.x, aimDir.z, 5)) {
        score += 45;
      } else if (hasCliffOrWaterNear(engine, target.pos, 5)) {
        score += 25;
      }
    } else {
      score -= 55;
    }
  }

  return score;
}

export function evaluateShotgunCandidate(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
): Candidate | null {
  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const dx = enemy.pos.x - origin.x;
  const dy = enemy.pos.y - origin.y;
  const dz = enemy.pos.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 0.1 || dist >= SHOTGUN_LOS_DIST) return null;

  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  const aimYaw = Math.atan2(dir.x, dir.z);
  const aimPitch = Math.asin(clamp(dir.y, -1, 1));
  if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) return null;

  const voxelHit = raycastVoxels(engine.grid, origin, dir, SHOTGUN_LOS_DIST);
  const unitHit = raycastUnits(engine.units, origin, dir, SHOTGUN_LOS_DIST, active.id);
  const hitUnitFirst =
    unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

  if (
    !hitUnitFirst ||
    !unitHit ||
    unitHit.unit.frozen ||
    unitHit.unit.teamIndex === active.teamIndex ||
    (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
  ) {
    return null;
  }

  const def = WEAPONS.shotgun;
  // Value Shotgun across its 2 shots per turn
  let score = def.maxDamage * 1.85;
  if (unitHit.unit.hp <= def.maxDamage * 2) {
    score += 25;
  }
  if (hasCliffOrWaterInDir(engine, unitHit.unit.pos, dir.x, dir.z, 5)) {
    score += 28;
  } else if (hasCliffOrWaterNear(engine, unitHit.unit.pos, 5)) {
    score += 18;
  }

  // Avoid point-blank self blast crater
  if (unitHit.distance < getExplosionDamageRadius(def.blastRadius) + 0.5) {
    score -= 40;
  }

  return {
    weaponId: 'shotgun',
    targetUnitId: unitHit.unit.id,
    aimYaw,
    aimPitch,
    power: 0,
    fuseSeconds: 0,
    preScored: score,
  };
}

export function evaluateSmgCandidate(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
): Candidate | null {
  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const dx = enemy.pos.x - origin.x;
  const dy = enemy.pos.y - origin.y;
  const dz = enemy.pos.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 0.2 || dist > SMG_LOS_DIST) return null;

  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  const aimYaw = Math.atan2(dir.x, dir.z);
  const aimPitch = Math.asin(clamp(dir.y, -1, 1));
  if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) return null;

  const voxelHit = raycastVoxels(engine.grid, origin, dir, SMG_LOS_DIST);
  const unitHit = raycastUnits(engine.units, origin, dir, SMG_LOS_DIST, active.id);
  const hitUnitFirst =
    unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

  if (
    !hitUnitFirst ||
    !unitHit ||
    unitHit.unit.frozen ||
    unitHit.unit.teamIndex === active.teamIndex ||
    (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
  ) {
    return null;
  }

  const def = WEAPONS.smg;
  // Expected ~6-8/10 bullet hits (30-40 dmg) depending on range
  const expectedHits = clamp(8 - Math.max(0, dist - 15) * 0.08, 6, 8);
  const expectedDamage = expectedHits * def.maxDamage;
  let score = expectedDamage;
  if (unitHit.unit.hp <= expectedDamage) {
    score += 25;
  }
  if (hasCliffOrWaterInDir(engine, unitHit.unit.pos, dir.x, dir.z, 5)) {
    score += 24;
  } else if (hasCliffOrWaterNear(engine, unitHit.unit.pos, 5)) {
    score += 14;
  }

  if (unitHit.distance < getExplosionDamageRadius(def.blastRadius) + 0.5) {
    score -= 35;
  }

  // Modest ammo conservation penalty so SMG competes naturally with Shotgun/Bazooka
  score -= 4;

  return {
    weaponId: 'smg',
    targetUnitId: unitHit.unit.id,
    aimYaw,
    aimPitch,
    power: 0,
    fuseSeconds: 0,
    preScored: score,
  };
}

export function evaluateSniperCandidate(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
): Candidate | null {
  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const dx = enemy.pos.x - origin.x;
  const dy = enemy.pos.y - origin.y;
  const dz = enemy.pos.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist <= 0.1 || dist >= SNIPER_RANGE) return null;

  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  const aimYaw = Math.atan2(dir.x, dir.z);
  const aimPitch = Math.asin(clamp(dir.y, -1, 1));
  if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) return null;

  const voxelHit = raycastVoxels(engine.grid, origin, dir, SNIPER_RANGE);
  const unitHit = raycastUnits(engine.units, origin, dir, SNIPER_RANGE, active.id);
  const hitUnitFirst =
    unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

  if (
    !hitUnitFirst ||
    !unitHit ||
    unitHit.unit.frozen ||
    unitHit.unit.teamIndex === active.teamIndex ||
    (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
  ) {
    return null;
  }

  const def = WEAPONS.sniper;
  let score = def.maxDamage;
  if (unitHit.unit.hp <= def.maxDamage) {
    score += 30;
  }
  if (hasCliffOrWaterInDir(engine, unitHit.unit.pos, dir.x, dir.z, 5)) {
    score += 28;
  } else if (hasCliffOrWaterNear(engine, unitHit.unit.pos, 5)) {
    score += 18;
  }

  return {
    weaponId: 'sniper',
    targetUnitId: unitHit.unit.id,
    aimYaw,
    aimPitch,
    power: 0,
    fuseSeconds: 0,
    preScored: score,
  };
}

export function evaluateBuildingHitscanCandidate(
  engine: MatchEngine,
  active: UnitState,
  sb: ScoredBuilding,
  weaponId: 'shotgun' | 'smg' | 'sniper',
  fortBuildings: readonly FortBuildingState[] | undefined,
): Candidate | null {
  const b = sb.building;
  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const maxRange =
    weaponId === 'sniper'
      ? SNIPER_RANGE
      : weaponId === 'smg'
        ? SMG_LOS_DIST
        : SHOTGUN_LOS_DIST;
  const def = WEAPONS[weaponId];

  // Primary exposed exterior face point, plus upper crown fallback for stepped towers/Wonders
  const probePoints: Vec3[] = [sb.aimPoint];
  if (b.bounds.maxY - sb.aimPoint.y >= 2.5) {
    const cx = (b.bounds.minX + b.bounds.maxX + 1) * 0.5;
    const cz = (b.bounds.minZ + b.bounds.maxZ + 1) * 0.5;
    const crownY = b.bounds.maxY - 0.5;
    if (engine.grid.isSolid(cx, Math.floor(crownY), cz)) {
      probePoints.push({ x: cx, y: crownY, z: cz });
    }
  }

  for (const targetPt of probePoints) {
    const dx = targetPt.x - origin.x;
    const dy = targetPt.y - origin.y;
    const dz = targetPt.z - origin.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0.5 || dist >= maxRange) continue;

    const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
    const aimYaw = Math.atan2(dir.x, dir.z);
    const aimPitch = Math.asin(clamp(dir.y, -1, 1));
    if (aimPitch < aimPitchMinFor(engine.grid.strip) || aimPitch > AIM_PITCH_MAX) continue;

    const voxelHit = raycastVoxels(engine.grid, origin, dir, maxRange);
    const unitHit = raycastUnits(engine.units, origin, dir, maxRange, active.id);
    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);

    // Reject probe if an ally or Fog-visible enemy unit intercepts the ray ahead of the building
    if (
      hitUnitFirst &&
      unitHit &&
      (unitHit.unit.teamIndex === active.teamIndex ||
        !engine.fog.enabled ||
        engine.fog.isUnitVisibleToTeam(active.teamIndex, unitHit.unit))
    ) {
      continue;
    }

    if (!voxelHit.hit || !isVoxelInFortBounds(voxelHit.voxel, b.bounds)) {
      continue;
    }

    // Guard against point-blank self blast crater
    const splashRadius = getExplosionDamageRadius(def.blastRadius);
    const minSafeDist = splashRadius + 0.5;
    if (voxelHit.distance < minSafeDist) {
      continue;
    }

    // For splash hitscan weapons (shotgun/sniper), reject if any ally unit or friendly building is inside splash reach
    if (weaponId === 'shotgun' || weaponId === 'sniper') {
      const hitsAllySplash = engine.units.some(
        (u) =>
          u.alive &&
          u.teamIndex === active.teamIndex &&
          distanceToUnitCapsule(voxelHit.point, u) <= splashRadius,
      );
      if (hitsAllySplash) {
        continue;
      }
      if (fortBuildings && fortBuildings.length > 0) {
        const buildingSplashRadius = Math.max(
          splashRadius,
          def.blastRadius * FORT_EXPLOSION_REACH_MULT,
        );
        const hitsFriendlyBuilding = fortBuildings.some(
          (fb) =>
            fb.alive &&
            fb.teamIndex === active.teamIndex &&
            distancePointToFortBounds(voxelHit.point, fb.bounds) <= buildingSplashRadius,
        );
        if (hitsFriendlyBuilding) {
          continue;
        }
      }
    }

    let expectedDamage: number;
    let score: number;
    if (weaponId === 'shotgun') {
      expectedDamage = def.maxDamage * 1.85;
      score = expectedDamage * FORT_BUILDING_DAMAGE_WEIGHT + sb.bonus;
      if (def.maxDamage * 2 >= b.hp) {
        score += b.kind === 'keep' || b.kind === 'wonder' ? 60 : 35;
      }
    } else if (weaponId === 'sniper') {
      expectedDamage = def.maxDamage;
      score = expectedDamage * FORT_BUILDING_DAMAGE_WEIGHT + sb.bonus;
      if (def.maxDamage >= b.hp) {
        score += b.kind === 'keep' || b.kind === 'wonder' ? 60 : 35;
      }
    } else {
      const expectedHits = clamp(8 - Math.max(0, dist - 15) * 0.08, 6, 8);
      expectedDamage = expectedHits * def.maxDamage;
      score = expectedDamage * FORT_BUILDING_DAMAGE_WEIGHT + sb.bonus - 4;
      if (expectedDamage >= b.hp) {
        score += b.kind === 'keep' || b.kind === 'wonder' ? 60 : 35;
      }
    }

    return {
      weaponId,
      targetUnitId: '',
      aimYaw,
      aimPitch,
      power: 0,
      fuseSeconds: 0,
      preScored: score,
    };
  }

  return null;
}
