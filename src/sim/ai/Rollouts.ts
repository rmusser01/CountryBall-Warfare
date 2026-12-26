// Playing a shot out before taking it: where a projectile or a strike comes down, and what the blasts,
// fire or gas there would be worth.
import { FORT_SIEGE_DAMAGE_MULT, FORT_SIEGE_SOURCES } from '../game/FortSystem';
import { GAS_CLOUD_RADIUS } from '../game/HazardSystem';
import { DEFAULT_SAFETY_FUSE, type MatchEngine } from '../game/MatchEngine';
import {
  FIXED_DT,
  type FortBuildingState,
  type ProjectileState,
  type UnitState,
  type Vec3,
  type WeaponId,
} from '../game/Types';
import { SKIPPING_WEAPONS, WEAPONS } from '../game/Weapons';
import { getExplosionDamageRadius } from '../physics/Explosion';
import { stepProjectile } from '../physics/PhysicsStepper';
import { distanceToUnitCapsule } from '../physics/VoxelRaycast';
import { clamp, distance3, getAimDirection } from '../core/math';
import type { Candidate } from './PlanTypes';
import { hasCliffOrWaterNear, isSteepTerrainAt } from './Terrain';
import { distancePointToFortBounds, isEnemyBuildingVisibleToTeam, getSiegeTargetBonus } from './FortActions';

export const FORT_BUILDING_DAMAGE_WEIGHT = 0.5;
export const FORT_EXPLOSION_REACH_MULT = 1.45;
const HAZARD_THROWABLE_SELF_MIN_DIST = 9.0;
const HAZARD_THROWABLE_ALLY_MIN_DIST = 5.5;
const FIRE_EMBER_ZONE_RADIUS = 5.0;
const MORTAR_SHRAPNEL_BONUS = 22;
const MORTAR_MAX_SIM_SECONDS = 6.0;
const AIRSTRIKE_BOMB_COUNT = 5;
const AIRSTRIKE_SPACING = 3.8;
const AIRSTRIKE_DROP_SPEED = -6;
const BAZOOKA_MAX_SIM_SECONDS = 4.5;
const SEA_SHOT_MAX_SIM_SECONDS = 12;
const BAZOOKA_LOW_G_MAX_SIM_SECONDS = 7.5;
const MORTAR_LOW_G_MAX_SIM_SECONDS = 9.0;
const AIRSTRIKE_MAX_SIM_SECONDS = 5.0;
export const DAMAGE_FALLOFF_FACTOR = 0.85;
const MIN_EXPLOSION_DAMAGE = 5;
export const LOW_GRAVITY_SCALE = 0.48;

export function scoreExplosionImpact(
  engine: MatchEngine,
  active: UnitState,
  impactPos: Vec3,
  radius: number,
  maxDamage: number,
  ignoreSelf = false,
  sourceWeaponId: WeaponId | undefined,
  fortBuildings: readonly FortBuildingState[] | undefined,
  seenBuildingBonus: Map<string, number> | undefined,
): { score: number; enemyDamage: number; selfOrAllyPenalty: number } {
  let enemyScore = 0;
  let selfOrAllyPenalty = 0;

  const damageRadius = getExplosionDamageRadius(radius);
  if (damageRadius <= 0) {
    return { score: 0, enemyDamage: 0, selfOrAllyPenalty: 0 };
  }

  for (const unit of engine.units) {
    if (!unit.alive || unit.frozen) continue;
    if (ignoreSelf && unit.id === active.id) continue;

    const dist = distanceToUnitCapsule(impactPos, unit);
    if (dist > damageRadius) continue;

    const falloffRatio = dist / damageRadius;
    const damage =
      maxDamage > 0
        ? Math.max(
            MIN_EXPLOSION_DAMAGE,
            Math.round(maxDamage * (1 - DAMAGE_FALLOFF_FACTOR * falloffRatio)),
          )
        : 0;

    if (unit.teamIndex !== active.teamIndex) {
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
        continue;
      }
      enemyScore += damage;
      if (damage >= unit.hp) {
        enemyScore += 30;
      }
      if (damage > 0 && hasCliffOrWaterNear(engine, unit.pos, 5)) {
        enemyScore += 18 * (1 - falloffRatio);
      }
    } else {
      const mult = unit.id === active.id ? 2.4 : 1.9;
      selfOrAllyPenalty += damage * mult;
      if (damage >= unit.hp) {
        selfOrAllyPenalty += 50;
      }
    }
  }

  if (fortBuildings && fortBuildings.length > 0 && maxDamage > 0 && radius > 0) {
    const effectiveRadius = Math.max(0.01, radius * FORT_EXPLOSION_REACH_MULT);
    const siegeMult =
      sourceWeaponId && FORT_SIEGE_SOURCES.has(sourceWeaponId) ? FORT_SIEGE_DAMAGE_MULT : 1.0;

    const pendingBonuses: Array<{ id: string; scaledBonus: number; killBonus: number }> = [];

    for (const b of fortBuildings) {
      if (!b.alive) continue;
      const dist = distancePointToFortBounds(impactPos, b.bounds);
      if (dist >= effectiveRadius) continue;

      const falloff = 1 - dist / effectiveRadius;
      const damage = Math.max(1, Math.round(maxDamage * falloff * siegeMult));

      if (b.teamIndex !== active.teamIndex) {
        if (!isEnemyBuildingVisibleToTeam(engine, active.teamIndex, b)) continue;
        enemyScore += damage * FORT_BUILDING_DAMAGE_WEIGHT;

        const scaledBonus = getSiegeTargetBonus(b) * falloff;
        const killBonus =
          !seenBuildingBonus && damage >= b.hp
            ? b.kind === 'keep' || b.kind === 'wonder'
              ? 60
              : 35
            : 0;
        pendingBonuses.push({ id: b.id, scaledBonus, killBonus });
      } else {
        const friendlyMult = b.kind === 'keep' || b.kind === 'wonder' ? 1.8 : 1.1;
        selfOrAllyPenalty += damage * friendlyMult;
      }
    }

    // Never let flat siege bonuses override self/ally or friendly-building penalties
    if (selfOrAllyPenalty === 0 && pendingBonuses.length > 0) {
      for (const entry of pendingBonuses) {
        if (seenBuildingBonus) {
          const prevBonus = seenBuildingBonus.get(entry.id) ?? 0;
          if (entry.scaledBonus > prevBonus) {
            enemyScore += entry.scaledBonus - prevBonus;
            seenBuildingBonus.set(entry.id, entry.scaledBonus);
          }
        } else {
          enemyScore += entry.scaledBonus + entry.killBonus;
        }
      }
    }
  }

  return {
    score: enemyScore - selfOrAllyPenalty,
    enemyDamage: enemyScore,
    selfOrAllyPenalty,
  };
}

function isSafeHazardLanding(
  engine: MatchEngine,
  active: UnitState,
  landingPos: Vec3,
  selfMinDist = HAZARD_THROWABLE_SELF_MIN_DIST,
  allyMinDist = HAZARD_THROWABLE_ALLY_MIN_DIST,
): boolean {
  if (distance3(active.pos, landingPos) < selfMinDist) {
    return false;
  }
  for (const u of engine.units) {
    if (!u.alive || u.frozen || u.id === active.id || u.teamIndex !== active.teamIndex) continue;
    if (distanceToUnitCapsule(landingPos, u) < allyMinDist) {
      return false;
    }
  }
  return true;
}

export function simulateAirstrikeCandidate(
  engine: MatchEngine,
  active: UnitState,
  target: Vec3,
  sweepYaw: number,
  fortBuildings: readonly FortBuildingState[] | undefined,
): number {
  const def = WEAPONS.airstrike;
  const sx = Math.sin(sweepYaw);
  const sz = Math.cos(sweepYaw);
  const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;
  const maxSteps = Math.ceil(AIRSTRIKE_MAX_SIM_SECONDS / FIXED_DT);

  let totalEnemyScore = 0;
  let totalPenalty = 0;
  const seenBuildingBonus = fortBuildings ? new Map<string, number>() : undefined;

  for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
    const offset = (i - half) * AIRSTRIKE_SPACING;
    const proj: ProjectileState = {
      id: 'sim_air',
      weaponId: 'airstrike',
      ownerId: active.id,
      pos: {
        x: target.x + sx * offset,
        y: engine.grid.sizeY + 11,
        z: target.z + sz * offset,
      },
      vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
      fuse: AIRSTRIKE_MAX_SIM_SECONDS,
      age: 0,
      bounces: false,
      bounceRestitution: 0,
      windFactor: def.windFactor,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
    };

    let impactPos: Vec3 | null = null;
    for (let s = 0; s < maxSteps; s++) {
      const res = stepProjectile(engine.grid, engine.units, proj, engine.wind, engine.waterLevel, FIXED_DT);
      if (res.drowned) break;
      if (res.hit || proj.fuse <= 0) {
        impactPos = res.hitPoint ? { ...res.hitPoint } : { ...proj.pos };
        break;
      }
    }

    if (impactPos) {
      const impact = scoreExplosionImpact(
        engine,
        active,
        impactPos,
        def.blastRadius,
        def.maxDamage,
        false,
        'airstrike',
        fortBuildings,
        seenBuildingBonus,
      );
      totalEnemyScore += impact.enemyDamage;
      totalPenalty += impact.selfOrAllyPenalty;
    }
  }

  // Weight friendly-fire penalty heavily and conserve limited airstrike ammo
  const net = totalEnemyScore * 0.75 - totalPenalty * 1.3 - 8;
  return totalEnemyScore > 0 && net >= 20 ? net : -Infinity;
}

export function simulateNapalmStrikeCandidate(
  engine: MatchEngine,
  active: UnitState,
  target: Vec3,
  sweepYaw: number,
  fortBuildings: readonly FortBuildingState[] | undefined,
): number {
  const def = WEAPONS.napalm_strike;
  const sx = Math.sin(sweepYaw);
  const sz = Math.cos(sweepYaw);
  const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;
  const maxSteps = Math.ceil(AIRSTRIKE_MAX_SIM_SECONDS / FIXED_DT);

  let totalImpactEnemy = 0;
  let totalPenalty = 0;
  const enemyBurnHeat = new Map<string, number>();
  const seenBuildingBonus = fortBuildings ? new Map<string, number>() : undefined;

  for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
    const offset = (i - half) * AIRSTRIKE_SPACING;
    const proj: ProjectileState = {
      id: 'sim_napalm',
      weaponId: 'napalm_strike',
      ownerId: active.id,
      pos: {
        x: target.x + sx * offset,
        y: engine.grid.sizeY - 2,
        z: target.z + sz * offset,
      },
      vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
      fuse: AIRSTRIKE_MAX_SIM_SECONDS,
      age: 0,
      bounces: false,
      bounceRestitution: 0,
      windFactor: def.windFactor,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
    };

    let impactPos: Vec3 | null = null;
    for (let s = 0; s < maxSteps; s++) {
      const res = stepProjectile(engine.grid, engine.units, proj, engine.wind, engine.waterLevel, FIXED_DT);
      if (res.drowned) break;
      if (res.hit || proj.fuse <= 0) {
        impactPos = res.hitPoint ? { ...res.hitPoint } : { ...proj.pos };
        break;
      }
    }

    if (!impactPos) continue;

    const impact = scoreExplosionImpact(
      engine,
      active,
      impactPos,
      def.blastRadius,
      def.maxDamage,
      false,
      'napalm_strike',
      fortBuildings,
      seenBuildingBonus,
    );
    totalImpactEnemy += impact.enemyDamage;
    totalPenalty += impact.selfOrAllyPenalty;

    for (const unit of engine.units) {
      if (!unit.alive || unit.frozen) continue;
      if (unit.teamIndex === active.teamIndex) {
        if (distance3(impactPos, unit.pos) < 6.0) {
          totalPenalty += unit.id === active.id ? 60 : 45;
        }
        continue;
      }
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
        continue;
      }
      const d = distanceToUnitCapsule(impactPos, unit);
      if (d <= 4.5) {
        const heat = (1 - d / 4.5) * 18 + 8;
        const prev = enemyBurnHeat.get(unit.id) ?? 0;
        enemyBurnHeat.set(unit.id, Math.min(32, prev + heat));
      }
    }
  }

  const enemiesHit = enemyBurnHeat.size;
  if (enemiesHit === 0 && totalImpactEnemy <= 0) {
    return -Infinity;
  }

  let burnTotal = 0;
  for (const heat of enemyBurnHeat.values()) {
    burnTotal += heat;
  }

  const clusterBonus = enemiesHit >= 2 ? 22 * (enemiesHit - 1) : 0;
  const cappedImpact =
    seenBuildingBonus && seenBuildingBonus.size > 0
      ? totalImpactEnemy * 0.7
      : Math.min(totalImpactEnemy, Math.max(1, enemiesHit) * 22) * 0.7;
  const net = cappedImpact + burnTotal + clusterBonus - totalPenalty * 1.3 - 14;
  return net >= 20 ? net : -Infinity;
}

export function simulateBallisticCandidate(
  engine: MatchEngine,
  active: UnitState,
  cand: Candidate,
  fortBuildings: readonly FortBuildingState[] | undefined,
): number {
  const impact = rolloutProjectileImpact(engine, active, cand);
  if (!impact) return -Infinity;

  if (cand.weaponId === 'cluster') {
    const spread = scoreExplosionImpact(
      engine,
      active,
      impact,
      5.5,
      44,
      false,
      'cluster',
      fortBuildings,
      undefined,
    );
    const selfDanger = scoreExplosionImpact(
      engine,
      active,
      impact,
      6.5,
      35,
      false,
      'cluster',
      fortBuildings,
      undefined,
    );
    const penalty = Math.max(spread.selfOrAllyPenalty, selfDanger.selfOrAllyPenalty);
    const net = spread.enemyDamage - penalty - 4;
    return spread.enemyDamage > 0 ? net : -Infinity;
  }

  if (cand.weaponId === 'mortar') {
    const def = WEAPONS.mortar;
    const scored = scoreExplosionImpact(
      engine,
      active,
      impact,
      def.blastRadius,
      def.maxDamage,
      false,
      'mortar',
      fortBuildings,
      undefined,
    );
    const shrapnelDanger = scoreExplosionImpact(
      engine,
      active,
      impact,
      6.0,
      28,
      false,
      'mortar',
      fortBuildings,
      undefined,
    );
    const penalty = Math.max(scored.selfOrAllyPenalty, shrapnelDanger.selfOrAllyPenalty);
    if (scored.enemyDamage <= 0) {
      if (shrapnelDanger.enemyDamage <= 0) return -Infinity;
      const spreadNet = shrapnelDanger.enemyDamage * 0.65 - penalty - 4;
      return spreadNet > 0 ? spreadNet : -Infinity;
    }
    return scored.enemyDamage + MORTAR_SHRAPNEL_BONUS - penalty - 13;
  }

  if (cand.weaponId === 'banana') {
    const spread = scoreExplosionImpact(
      engine,
      active,
      impact,
      6.5,
      75,
      false,
      'banana',
      fortBuildings,
      undefined,
    );
    const selfDanger = scoreExplosionImpact(
      engine,
      active,
      impact,
      8.0,
      50,
      false,
      'banana',
      fortBuildings,
      undefined,
    );
    const penalty = Math.max(spread.selfOrAllyPenalty, selfDanger.selfOrAllyPenalty);
    const net = spread.enemyDamage - penalty - 6;
    return spread.enemyDamage > 0 ? net : -Infinity;
  }

  if (cand.weaponId === 'holy_grenade') {
    const def = WEAPONS.holy_grenade;
    const scored = scoreExplosionImpact(
      engine,
      active,
      impact,
      def.blastRadius,
      def.maxDamage,
      false,
      'holy_grenade',
      fortBuildings,
      undefined,
    );
    return scored.enemyDamage > 0 ? scored.score - 6 : -Infinity;
  }

  if (cand.weaponId === 'molotov') {
    if (!isSafeHazardLanding(engine, active, impact)) {
      return -Infinity;
    }
    const def = WEAPONS.molotov;
    const direct = scoreExplosionImpact(
      engine,
      active,
      impact,
      def.blastRadius,
      def.maxDamage,
      false,
      'molotov',
      fortBuildings,
      undefined,
    );
    let burnScore = 0;
    let enemiesInFire = 0;
    let allySoftPenalty = 0;

    for (const unit of engine.units) {
      if (!unit.alive || unit.frozen) continue;
      if (unit.teamIndex === active.teamIndex) {
        if (distance3(impact, unit.pos) < 7.0) {
          allySoftPenalty += 20;
        }
        continue;
      }
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
        continue;
      }
      const d = distanceToUnitCapsule(impact, unit);
      if (d <= FIRE_EMBER_ZONE_RADIUS) {
        const falloff = 1 - d / FIRE_EMBER_ZONE_RADIUS;
        burnScore += Math.round(24 * (0.4 + 0.6 * falloff));
        enemiesInFire++;
        if (hasCliffOrWaterNear(engine, unit.pos, 4)) {
          burnScore += 8;
        }
      }
    }

    if (enemiesInFire === 0 && direct.enemyDamage <= 0) {
      return -Infinity;
    }
    const multiBonus = enemiesInFire >= 2 ? (enemiesInFire - 1) * 14 : 0;
    const net =
      direct.enemyDamage + burnScore + multiBonus - direct.selfOrAllyPenalty - allySoftPenalty - 6;
    return net > 0 ? net : -Infinity;
  }

  if (cand.weaponId === 'mustard_gas') {
    if (!isSafeHazardLanding(engine, active, impact)) {
      return -Infinity;
    }
    let enemyScore = 0;
    let unpoisonedHit = 0;

    for (const unit of engine.units) {
      if (!unit.alive || unit.frozen) continue;
      const d = distanceToUnitCapsule(impact, unit);
      if (d > GAS_CLOUD_RADIUS) continue;

      if (unit.teamIndex === active.teamIndex) {
        return -Infinity;
      }
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, unit)) {
        continue;
      }
      if (!unit.poisoned) {
        enemyScore += 36 + (unit.hp >= 40 ? 8 : 0);
        unpoisonedHit++;
      } else {
        enemyScore += 4;
      }
    }

    if (unpoisonedHit === 0) {
      return -Infinity;
    }
    const multiBonus = unpoisonedHit >= 2 ? (unpoisonedHit - 1) * 18 : 0;
    const net = enemyScore + multiBonus - 8;
    return net > 0 ? net : -Infinity;
  }

  if (cand.weaponId === 'sticky_clay') {
    const def = WEAPONS.sticky_clay;
    const scored = scoreExplosionImpact(
      engine,
      active,
      impact,
      def.blastRadius,
      def.maxDamage,
      false,
      'sticky_clay',
      fortBuildings,
      undefined,
    );
    if (scored.enemyDamage <= 0) return -Infinity;
    const steepBonus = isSteepTerrainAt(engine, impact) ? 10 : 0;
    const net = scored.score + steepBonus - 11;
    return net > 0 ? net : -Infinity;
  }

  const def = WEAPONS[cand.weaponId];
  const scored = scoreExplosionImpact(
    engine,
    active,
    impact,
    def.blastRadius,
    def.maxDamage,
    false,
    cand.weaponId,
    fortBuildings,
    undefined,
  );
  return scored.enemyDamage > 0 ? scored.score : -Infinity;
}

export function rolloutProjectileImpact(
  engine: MatchEngine,
  active: UnitState,
  cand: Candidate,
): Vec3 | null {
  const def = WEAPONS[cand.weaponId];
  const aimDir = getAimDirection(cand.aimYaw, cand.aimPitch);
  const speed = def.minSpeed + (def.maxSpeed - def.minSpeed) * clamp(cand.power, 0, 1);

  const baseOrigin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const offsetOrigin: Vec3 = {
    x: baseOrigin.x + aimDir.x * 1.3,
    y: baseOrigin.y + aimDir.y * 1.3,
    z: baseOrigin.z + aimDir.z * 1.3,
  };
  const spawnPos = engine.grid.isSolid(offsetOrigin.x, offsetOrigin.y, offsetOrigin.z)
    ? { ...baseOrigin }
    : offsetOrigin;

  const fuse = def.hasFuse
    ? cand.fuseSeconds
    : cand.weaponId === 'torpedo' || cand.weaponId === 'depth_charge'
      ? SEA_SHOT_MAX_SIM_SECONDS
      : cand.weaponId === 'mortar'
        ? engine.lowGravityActive
          ? MORTAR_LOW_G_MAX_SIM_SECONDS
          : MORTAR_MAX_SIM_SECONDS
        : engine.lowGravityActive
          ? BAZOOKA_LOW_G_MAX_SIM_SECONDS
          : BAZOOKA_MAX_SIM_SECONDS;
  const proj: ProjectileState = {
    id: 'sim_proj',
    weaponId: cand.weaponId,
    ownerId: active.id,
    pos: spawnPos,
    vel: {
      x: aimDir.x * speed,
      y: aimDir.y * speed,
      z: aimDir.z * speed,
    },
    fuse,
    age: 0,
    bounces: def.bounces,
    bounceRestitution: def.bounceRestitution,
    skips: SKIPPING_WEAPONS.has(cand.weaponId) ? 0 : undefined,
    windFactor: def.windFactor,
    blastRadius: def.blastRadius,
    maxDamage: def.maxDamage,
    knockbackStrength: def.knockbackStrength,
    gravityScale: engine.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0,
  };

  const maxSteps = Math.ceil(DEFAULT_SAFETY_FUSE / FIXED_DT) + 2; // the fuse ends it sooner
  for (let s = 0; s < maxSteps; s++) {
    const res = stepProjectile(
      engine.grid,
      engine.units,
      proj,
      engine.wind,
      engine.waterLevel,
      FIXED_DT,
    );
    if (res.drowned) {
      return null;
    }
    // Skips take a shot past the time a plain one needs: let it fly on for as long as the real one.
    if (proj.skips && !def.hasFuse) proj.fuse = DEFAULT_SAFETY_FUSE - proj.age;

    if (proj.bounces) {
      if (res.hit) {
        proj.vel.x *= -0.35;
        proj.vel.z *= -0.35;
        proj.vel.y = Math.max(2, Math.abs(proj.vel.y) * 0.25);
      }
      if (proj.fuse <= 0) {
        return { ...proj.pos };
      }
    } else if (res.hit || proj.fuse <= 0) {
      return res.hitPoint ? { ...res.hitPoint } : { ...proj.pos };
    }
  }

  return null;
}
