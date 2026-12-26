// The super weapons: whether one is worth firing now, and where the placed ones should come down.
import { FORT_SIEGE_DAMAGE_MULT } from '../../game/FortSystem';
import type { MatchEngine } from '../../game/MatchEngine';
import type { FortBuildingState, UnitState, Vec3, WeaponId } from '../../game/Types';
import { WEAPONS } from '../../game/Weapons';
import { getExplosionDamageRadius } from '../../physics/Explosion';
import { distanceToUnitCapsule } from '../../physics/VoxelRaycast';
import { distance3 } from '../../core/math';
import type { SuperStrikeWeaponId, Candidate, PlanContext, ScoredBuilding } from '../PlanTypes';
import { TREMOR_EDGE_MAX_DIST, getEdgeProximity } from '../Terrain';
import { distancePointToFortBounds, horizontalDistancePointToFortBounds } from '../FortActions';
import { FORT_BUILDING_DAMAGE_WEIGHT, FORT_EXPLOSION_REACH_MULT, DAMAGE_FALLOFF_FACTOR } from '../Rollouts';
import { horizontalDistance } from './shared';

// Wave 4 super weapons
// Wave 4 super weapons
const SUPER_THROTTLE_ROUNDS = 2;
const SUPER_MIN_EXPECTED_DAMAGE = 60;
const SUPER_MIN_TARGETS_HIT = 2;
const SUPER_EXTRA_ENEMY_BONUS = 4;
const SUPER_EXTRA_ENEMY_BONUS_CAP = 12;
const NUKE_WATER_RISE = 3.5;
const NUKE_ALLY_SAFE_MARGIN = 5;
const NUKE_ENEMY_DROWN_MARGIN = 1;
const NUKE_RADIATION_DAMAGE = 5;
const DROWN_EXPECTED_DAMAGE = 100;
const FALLOUT_SURGE_SCORE = 88;
const TREMOR_SCORE = 70;
const TREMOR_EDGE_ADVANTAGE = 3;
const METEOR_BARRAGE_SCORE = 72;
const LASER_DAMAGE_MARGIN = 1.5;

export const SUPER_WEAPON_IDS: readonly WeaponId[] = [
  'obelisk',
  'earthquake',
  'nuke',
  'meteor_barrage',
  'orbital_laser',
  'bomb_500kg',
];

interface PlacementSuperSpec {
  id: SuperStrikeWeaponId;
  damageRadius: number;
  /** Laser burns a vertical column: measure horizontally for both hits and safety. */
  horizontal: boolean;
  /** True when the strike descends through a full vertical column (obelisk, laser): measure self/ally safety horizontally. */
  horizontalSafety: boolean;
  selfMinDist: number;
  baseScore: number;
  expectedDamage: (dist: number, damageRadius: number) => number;
}

const PLACEMENT_SUPERS: readonly PlacementSuperSpec[] = [
  {
    id: 'obelisk',
    damageRadius: getExplosionDamageRadius(WEAPONS.obelisk.blastRadius),
    horizontal: false,
    horizontalSafety: true,
    selfMinDist: 10,
    baseScore: 85,
    expectedDamage: () => 75,
  },
  {
    id: 'orbital_laser',
    damageRadius: WEAPONS.orbital_laser.blastRadius + LASER_DAMAGE_MARGIN,
    horizontal: true,
    horizontalSafety: true,
    selfMinDist: 10,
    baseScore: 82,
    expectedDamage: () => 60,
  },
  {
    id: 'bomb_500kg',
    damageRadius: getExplosionDamageRadius(WEAPONS.bomb_500kg.blastRadius),
    horizontal: false,
    horizontalSafety: false,
    selfMinDist: 18,
    baseScore: 92,
    expectedDamage: (dist, r) => 100 * (1 - DAMAGE_FALLOFF_FACTOR * Math.min(1, dist / r)),
  },
];

/**
 * Wave 4 super weapon candidates (pre-scored). Strictly ammo-gated, throttled to one super per
 * team every 2 rounds, scored only against unfrozen enemies (and visible enemy Fort structures)
 * visible to the CPU team.
 */
export function buildSuperCandidates(ctx: PlanContext): Candidate[] {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  if (!team || !SUPER_WEAPON_IDS.some((id) => team.ammo[id] > 0)) return [];
  const lastRound = ctx.lastSuperRoundByTeam.get(active.teamIndex);
  if (lastRound !== undefined && engine.roundNumber - lastRound < SUPER_THROTTLE_ROUNDS) return [];

  const enemies = engine.units.filter(
    (u) =>
      u.alive &&
      !u.frozen &&
      u.teamIndex !== active.teamIndex &&
      (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)),
  );
  const enemyBuildings = ctx.buildings;
  if (enemies.length === 0 && enemyBuildings.length === 0) return [];
  const allies = engine.units.filter((u) => u.alive && u.teamIndex === active.teamIndex);

  const candidates: Candidate[] = [];
  const makeCandidate = (weaponId: WeaponId, preScored: number, superTarget?: Vec3): Candidate => ({
    weaponId,
    targetUnitId: enemies[0]?.id ?? '',
    aimYaw: active.aimYaw,
    aimPitch: active.aimPitch,
    power: 0,
    fuseSeconds: 0,
    superTarget,
    preScored,
  });

  // Placement supers: Obelisk, Orbital Laser, 500KG Bomb
  for (const spec of PLACEMENT_SUPERS) {
    if (team.ammo[spec.id] <= 0) continue;
    const best = findBestPlacementTarget(
      engine,
      active,
      spec,
      enemies,
      allies,
      enemyBuildings,
      ctx.fortBuildings,
    );
    if (best) candidates.push(makeCandidate(spec.id, best.score, best.target));
  }

  // Fallout Surge: every ally safely above the new waterline
  if (team.ammo.nuke > 0 && enemies.length > 0) {
    const surgeLine = engine.waterLevel + NUKE_WATER_RISE;
    const alliesSafe = allies.every((u) => u.pos.y >= surgeLine + NUKE_ALLY_SAFE_MARGIN);
    let drowned = 0;
    let expected = 0;
    for (const e of enemies) {
      if (e.pos.y < surgeLine + NUKE_ENEMY_DROWN_MARGIN) {
        drowned++;
        expected += DROWN_EXPECTED_DAMAGE;
      } else {
        expected += Math.min(NUKE_RADIATION_DAMAGE, Math.max(0, e.hp - 1));
      }
    }
    if (
      alliesSafe &&
      (enemies.length >= 2 || drowned > 0) &&
      passesSuperValueGate(expected, enemies.length)
    ) {
      candidates.push(makeCandidate('nuke', FALLOUT_SURGE_SCORE));
    }
  }

  // Tectonic Tremor: enemies stand much closer to ledges / water than allies
  if (team.ammo.earthquake > 0 && enemies.length > 0 && passesSuperValueGate(0, enemies.length)) {
    const unfrozenAllies = allies.filter((u) => !u.frozen);
    const mean = (units: UnitState[]): number =>
      units.length === 0
        ? TREMOR_EDGE_MAX_DIST
        : units.reduce((sum, u) => sum + getEdgeProximity(engine, u.pos), 0) / units.length;
    if (mean(enemies) <= mean(unfrozenAllies) - TREMOR_EDGE_ADVANTAGE) {
      candidates.push(makeCandidate('earthquake', TREMOR_SCORE));
    }
  }

  // Meteor Barrage: island-wide, only when not outnumbering the enemy
  if (team.ammo.meteor_barrage > 0 && enemies.length >= 2 && allies.length <= enemies.length) {
    candidates.push(makeCandidate('meteor_barrage', METEOR_BARRAGE_SCORE));
  }

  return candidates;
}

function passesSuperValueGate(expectedDamage: number, targetsHit: number): boolean {
  return expectedDamage >= SUPER_MIN_EXPECTED_DAMAGE || targetsHit >= SUPER_MIN_TARGETS_HIT;
}

/** Best safe target (a visible enemy, pairwise midpoint, cluster centroid, or visible Fort building) for a placement super. */
function findBestPlacementTarget(
  engine: MatchEngine,
  active: UnitState,
  spec: PlacementSuperSpec,
  enemies: UnitState[],
  allies: UnitState[],
  enemyBuildings: readonly ScoredBuilding[],
  fortBuildings: readonly FortBuildingState[] | undefined,
): { target: Vec3; score: number } | null {
  const distTo = (target: Vec3, unit: UnitState): number =>
    spec.horizontal ? horizontalDistance(target, unit.pos) : distanceToUnitCapsule(target, unit);
  const safetyDistTo = (target: Vec3, unit: UnitState): number =>
    spec.horizontalSafety ? horizontalDistance(target, unit.pos) : distanceToUnitCapsule(target, unit);

  const rawTargets: Vec3[] = [];
  const clusterRadius = spec.damageRadius * 2;
  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    rawTargets.push({ ...enemy.pos });

    // Pairwise midpoints catch enemy pairs spaced between R and 2R apart.
    for (let j = i + 1; j < enemies.length; j++) {
      const other = enemies[j];
      if (distTo(enemy.pos, other) <= clusterRadius) {
        rawTargets.push({
          x: (enemy.pos.x + other.pos.x) * 0.5,
          y: (enemy.pos.y + other.pos.y) * 0.5,
          z: (enemy.pos.z + other.pos.z) * 0.5,
        });
      }
    }

    // Multi-enemy cluster centroid within 2R (pairs are already covered above).
    const cluster = enemies.filter((e) => distTo(enemy.pos, e) <= clusterRadius);
    if (cluster.length >= 3) {
      const n = cluster.length;
      rawTargets.push({
        x: cluster.reduce((s, e) => s + e.pos.x, 0) / n,
        y: cluster.reduce((s, e) => s + e.pos.y, 0) / n,
        z: cluster.reduce((s, e) => s + e.pos.z, 0) / n,
      });
    }
  }

  for (const sb of enemyBuildings) {
    rawTargets.push({ ...sb.aimPoint });
  }

  const buildingEffectiveRadius = Math.max(0.01, WEAPONS[spec.id].blastRadius * FORT_EXPLOSION_REACH_MULT);

  let best: { target: Vec3; score: number; expected: number } | null = null;
  for (const raw of rawTargets) {
    // Reject water/void columns and snap Y to the real impact surface before safety and damage checks.
    const surfY = engine.grid.getSurfaceY(raw.x, raw.z);
    if (surfY < engine.waterLevel) continue;
    const target: Vec3 = { x: raw.x, y: surfY + 1, z: raw.z };

    const selfDist = spec.horizontalSafety
      ? horizontalDistance(active.pos, target)
      : distance3(active.pos, target);
    if (selfDist <= spec.selfMinDist) continue;
    if (allies.some((ally) => safetyDistTo(target, ally) <= spec.damageRadius)) continue;

    // Avoid blasting own Keep/Wonder/buildings with friendly super strikes
    if (fortBuildings && fortBuildings.length > 0) {
      const hitsFriendlyBuilding = fortBuildings.some(
        (b) =>
          b.alive &&
          b.teamIndex === active.teamIndex &&
          (spec.horizontalSafety
            ? horizontalDistancePointToFortBounds(target, b.bounds)
            : distancePointToFortBounds(target, b.bounds)) <= buildingEffectiveRadius,
      );
      if (hitsFriendlyBuilding) continue;
    }

    let hits = 0;
    let expected = 0;
    let siegeBonus = 0;
    for (const enemy of enemies) {
      const d = distTo(target, enemy);
      if (d > spec.damageRadius) continue;
      hits++;
      expected += spec.expectedDamage(Math.max(0, d), spec.damageRadius);
    }
    for (const sb of enemyBuildings) {
      const d = distancePointToFortBounds(target, sb.building.bounds);
      if (d >= buildingEffectiveRadius) continue;
      const falloff = 1 - d / buildingEffectiveRadius;
      hits++;
      expected +=
        spec.expectedDamage(Math.max(0, d), buildingEffectiveRadius) *
        FORT_SIEGE_DAMAGE_MULT *
        FORT_BUILDING_DAMAGE_WEIGHT;
      siegeBonus = Math.max(siegeBonus, sb.bonus * falloff);
    }

    if (hits === 0 || !passesSuperValueGate(expected + siegeBonus * 0.5, hits)) continue;

    const score =
      spec.baseScore +
      Math.min(SUPER_EXTRA_ENEMY_BONUS_CAP, SUPER_EXTRA_ENEMY_BONUS * (hits - 1)) +
      siegeBonus * 0.4;
    if (!best || score > best.score || (score === best.score && expected > best.expected)) {
      best = { target, score, expected };
    }
  }
  return best ? { target: best.target, score: best.score } : null;
}
