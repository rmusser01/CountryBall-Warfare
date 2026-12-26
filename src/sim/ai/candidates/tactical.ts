// Candidate section 0: the free buffs and Permafrost Shell, and with them the super weapons.
import type { MatchEngine } from '../../game/MatchEngine';
import type { UnitState, WeaponId } from '../../game/Types';
import { hasRoofOverhead } from '../../voxel/VoxelGrid';
import { engineOf } from '../CpuView';
import { distance3 } from '../../core/math';
import type { CandidateLists, PlanContext } from '../PlanTypes';
import { buildSuperCandidates } from './supers';

const LOW_GRAVITY_MIN_TARGET_DIST = 52;
const OVERCHARGE_ENEMY_HP_MIN = 55;
const OVERCHARGE_SCORE = 85;
const LOW_GRAVITY_SCORE = 84;
const DEFENSIVE_FREEZE_HP_MAX = 45;
export const DEFENSIVE_FREEZE_SCORE = 54;

const OFFENSIVE_WEAPON_IDS: readonly WeaponId[] = [
  'bazooka',
  'mortar',
  'homing',
  'falcon',
  'airstrike',
  'napalm_strike',
  'grenade',
  'cluster',
  'banana',
  'holy_grenade',
  'molotov',
  'mustard_gas',
  'sticky_clay',
  'ram',
  'hussar',
  'babushka',
  'bison',
  'dynamite',
  'shotgun',
  'sniper',
  'smg',
  'bat',
  'uppercut',
  'battle_axe',
];

function hasUsableOffensiveWeapon(ammo: Record<WeaponId, number>): boolean {
  for (const id of OFFENSIVE_WEAPON_IDS) {
    if (ammo[id] > 0) return true;
  }
  return false;
}

export function canUseDefensiveFreeze(engine: MatchEngine, active: UnitState): boolean {
  const team = engine.teams[active.teamIndex];
  if (!team || team.ammo.freeze <= 0 || active.frozen) {
    return false;
  }
  let aliveAllies = 0;
  let aliveEnemies = 0;
  for (const u of engineOf(engine).units) {
    if (!u.alive) continue;
    if (u.teamIndex === active.teamIndex) {
      aliveAllies++;
    } else {
      aliveEnemies++;
    }
  }
  if (aliveEnemies === 0) return false;
  return active.hp <= DEFENSIVE_FREEZE_HP_MAX || aliveEnemies > aliveAllies;
}

export function addUtilityCandidates(ctx: PlanContext, lists: CandidateLists): void {
  const { engine, active, targets, buildings } = ctx;
  const team = engine.teams[active.teamIndex];
  const { tactical } = lists;

  // 0. Wave 3 tactical utilities & free-action buffs (Overcharge, Lunar Boots, defensive Permafrost Shell)
  if (team) {
    let unfrozenVisibleCount = 0;
    let anyEnemyHighHp = false;
    let nearestUnfrozenDist = Infinity;
    for (const u of engine.units) {
      if (!u.alive || u.frozen || u.teamIndex === active.teamIndex) continue;
      if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) {
        continue;
      }
      unfrozenVisibleCount++;
      if (u.hp >= OVERCHARGE_ENEMY_HP_MIN) {
        anyEnemyHighHp = true;
      }
      const d = distance3(active.pos, u.pos);
      if (d < nearestUnfrozenDist) {
        nearestUnfrozenDist = d;
      }
    }

    const hasHighValueSiegeTarget = buildings.some(
      (sb) => sb.building.kind === 'wonder' || sb.building.kind === 'keep',
    );
    if (buildings.length > 0) {
      for (const sb of buildings) {
        const d = distance3(active.pos, sb.aimPoint);
        if (d < nearestUnfrozenDist) {
          nearestUnfrozenDist = d;
        }
      }
    }

    if (
      !engine.doubleDamageUsedThisTurn &&
      team.ammo.double_damage > 0 &&
      engine.damageMultiplier <= 1 &&
      (unfrozenVisibleCount > 0 || hasHighValueSiegeTarget) &&
      (anyEnemyHighHp || unfrozenVisibleCount >= 2 || hasHighValueSiegeTarget) &&
      hasUsableOffensiveWeapon(team.ammo)
    ) {
      tactical.push({
        weaponId: 'double_damage',
        targetUnitId: targets[0]?.unit.id ?? '',
        aimYaw: active.aimYaw,
        aimPitch: active.aimPitch,
        power: 0,
        fuseSeconds: 0,
        preScored: OVERCHARGE_SCORE,
      });
    }

    if (
      !engine.lowGravityUsedThisTurn &&
      team.ammo.low_gravity > 0 &&
      !engine.lowGravityActive &&
      (unfrozenVisibleCount > 0 || buildings.length > 0) &&
      nearestUnfrozenDist >= LOW_GRAVITY_MIN_TARGET_DIST &&
      (team.ammo.bazooka > 0 || team.ammo.grenade > 0) &&
      team.ammo.sniper === 0 &&
      team.ammo.mortar === 0 &&
      team.ammo.airstrike === 0 &&
      team.ammo.napalm_strike === 0 &&
      team.ammo.falcon === 0 &&
      team.ammo.homing === 0 &&
      !hasRoofOverhead(engine.grid, active.pos)
    ) {
      tactical.push({
        weaponId: 'low_gravity',
        targetUnitId: targets[0]?.unit.id ?? '',
        aimYaw: active.aimYaw,
        aimPitch: active.aimPitch,
        power: 0,
        fuseSeconds: 0,
        preScored: LOW_GRAVITY_SCORE,
      });
    }

    if (canUseDefensiveFreeze(engine, active)) {
      tactical.push({
        weaponId: 'freeze',
        targetUnitId: '',
        aimYaw: active.aimYaw,
        aimPitch: active.aimPitch,
        power: 0,
        fuseSeconds: 0,
        preScored: DEFENSIVE_FREEZE_SCORE,
      });
    }

    tactical.push(...buildSuperCandidates(ctx));
  }
}
