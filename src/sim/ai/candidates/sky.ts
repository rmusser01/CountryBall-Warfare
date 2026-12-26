// Candidate sections 3, 4 and 4b: the Homing Missile, the Airstrike and the Napalm Strike.
import type { Vec3 } from '../../game/Types';
import { WEAPONS } from '../../game/Weapons';
import { hasRoofOverhead } from '../../voxel/VoxelGrid';
import { clamp, distance3 } from '../../core/math';
import type { CandidateLists, CandidateTarget, PlanContext } from '../PlanTypes';
import { scoreExplosionImpact } from '../Rollouts';
import {
  HOMING_LAUNCH_PITCH_RAD,
  HOMING_LAUNCH_POWER,
  HOMING_AMMO_PENALTY,
  isHomingLaunchBlocked,
} from './shared';

const NAPALM_CLUSTER_DIST = 10;

export function addHomingCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  diving: boolean,
  hasClearLos: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, directYaw } = target;
  const { tactical } = lists;

  // 3. Covered target with clear sky: Homing Missile
  if (
    team &&
    !diving &&
    team.ammo.homing > 0 &&
    !hasClearLos &&
    !hasRoofOverhead(engine.grid, active.pos) &&
    !hasRoofOverhead(engine.grid, enemy.pos) &&
    !isHomingLaunchBlocked(engine, active, directYaw)
  ) {
    const homingImpact = scoreExplosionImpact(
      engine,
      active,
      enemy.pos,
      WEAPONS.homing.blastRadius,
      WEAPONS.homing.maxDamage,
      false,
      'homing',
      ctx.fortBuildings,
      undefined,
    );
    const homingScore = homingImpact.score - HOMING_AMMO_PENALTY;
    if (homingImpact.enemyDamage > 0 && homingScore > 0) {
      tactical.push({
        weaponId: 'homing',
        targetUnitId: enemy.id,
        aimYaw: directYaw,
        aimPitch: HOMING_LAUNCH_PITCH_RAD,
        power: HOMING_LAUNCH_POWER,
        fuseSeconds: 0,
        homingTarget: { ...enemy.pos },
        preScored: homingScore,
      });
    }
  }
}

export function addAirstrikeCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  hasClearLos: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dist, directYaw } = target;
  const { tactical } = lists;

  // 4. Covered or clustered: Airstrike
  if (team && team.ammo.airstrike > 0) {
    const nearbyEnemy = engine.units.find(
      (u) =>
        u.alive &&
        !u.frozen &&
        u.teamIndex !== active.teamIndex &&
        u.id !== enemy.id &&
        (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
        distance3(enemy.pos, u.pos) <= 10,
    );
    const isCoveredOrClustered = Boolean(nearbyEnemy) || !hasClearLos || dist > 18;
    if (isCoveredOrClustered) {
      const targetCenter: Vec3 = nearbyEnemy
        ? {
            x: (enemy.pos.x + nearbyEnemy.pos.x) * 0.5,
            y: (enemy.pos.y + nearbyEnemy.pos.y) * 0.5,
            z: (enemy.pos.z + nearbyEnemy.pos.z) * 0.5,
          }
        : { ...enemy.pos };
      const sweepYaw = nearbyEnemy
        ? Math.atan2(nearbyEnemy.pos.x - enemy.pos.x, nearbyEnemy.pos.z - enemy.pos.z)
        : directYaw;

      // Compensate slightly for airstrike wind drift over ~1.9s drop
      const driftT = 1.9;
      const compTarget: Vec3 = {
        x: clamp(
          targetCenter.x - 0.5 * engine.wind.x * WEAPONS.airstrike.windFactor * driftT * driftT,
          4,
          engine.grid.sizeX - 4,
        ),
        y: targetCenter.y,
        z: clamp(
          targetCenter.z - 0.5 * engine.wind.z * WEAPONS.airstrike.windFactor * driftT * driftT,
          4,
          engine.grid.sizeZ - 4,
        ),
      };

      tactical.push({
        weaponId: 'airstrike',
        targetUnitId: enemy.id,
        aimYaw: directYaw,
        aimPitch: 0.2,
        power: 0,
        fuseSeconds: 0,
        airstrikeTarget: compTarget,
        airstrikeSweepYaw: sweepYaw,
      });
    }
  }
}

export function addNapalmCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  hasClearLos: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dist, directYaw } = target;
  const { tactical } = lists;

  // 4b. Clustered or un-roofed targets: Napalm Strike (wind-compensated)
  if (team && team.ammo.napalm_strike > 0 && !hasRoofOverhead(engine.grid, active.pos)) {
    const nearbyEnemy = engine.units.find(
      (u) =>
        u.alive &&
        !u.frozen &&
        u.teamIndex !== active.teamIndex &&
        u.id !== enemy.id &&
        (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
        distance3(enemy.pos, u.pos) <= NAPALM_CLUSTER_DIST,
    );
    const enemyUnroofed = !hasRoofOverhead(engine.grid, enemy.pos);
    if (nearbyEnemy || (enemyUnroofed && (!hasClearLos || dist > 18))) {
      const targetCenter: Vec3 = nearbyEnemy
        ? {
            x: (enemy.pos.x + nearbyEnemy.pos.x) * 0.5,
            y: (enemy.pos.y + nearbyEnemy.pos.y) * 0.5,
            z: (enemy.pos.z + nearbyEnemy.pos.z) * 0.5,
          }
        : { ...enemy.pos };
      const sweepYaw = nearbyEnemy
        ? Math.atan2(nearbyEnemy.pos.x - enemy.pos.x, nearbyEnemy.pos.z - enemy.pos.z)
        : directYaw;

      // Compute exact drop duration from y = grid.sizeY - 2 with v0 = -6, g = 32
      const dropH = Math.max(4, engine.grid.sizeY - 2 - targetCenter.y);
      const driftT = (-6 + Math.sqrt(36 + 64 * dropH)) / 32;
      const wf = WEAPONS.napalm_strike.windFactor;
      const compTarget: Vec3 = {
        x: clamp(
          targetCenter.x - 0.5 * engine.wind.x * wf * driftT * driftT,
          4,
          engine.grid.sizeX - 4,
        ),
        y: targetCenter.y,
        z: clamp(
          targetCenter.z - 0.5 * engine.wind.z * wf * driftT * driftT,
          4,
          engine.grid.sizeZ - 4,
        ),
      };

      tactical.push({
        weaponId: 'napalm_strike',
        targetUnitId: enemy.id,
        aimYaw: directYaw,
        aimPitch: 0.2,
        power: 0,
        fuseSeconds: 0,
        airstrikeTarget: compTarget,
        airstrikeSweepYaw: sweepYaw,
      });
    }
  }
}
