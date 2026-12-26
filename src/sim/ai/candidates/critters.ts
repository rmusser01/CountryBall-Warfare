// Candidate sections 3b, 3c and 3d: the Carrier Falcon, the Winged Hussar and the ground walkers.
import type { MatchEngine } from '../../game/MatchEngine';
import type { UnitState, Vec3 } from '../../game/Types';
import { WEAPONS } from '../../game/Weapons';
import { raycastVoxels } from '../../physics/VoxelRaycast';
import { hasRoofOverhead } from '../../voxel/VoxelGrid';
import { clamp, distance3, getAimDirection } from '../../core/math';
import type { CandidateLists, CandidateTarget, PlanContext } from '../PlanTypes';
import { PROBE_RISE, groundYAt, getUnitFloorY, hasCliffOrWaterNear } from '../Terrain';
import { scoreExplosionImpact } from '../Rollouts';
import {
  FALCON_AMMO_PENALTY,
  FALCON_MIN_DIST,
  FALCON_CLIMB_PITCH_RAD,
  FALCON_CLIMB_CLEARANCE,
} from './shared';

const GROUND_CRITTER_MIN_DIST = 8;
const GROUND_CRITTER_MAX_DIST = 38;
const GROUND_CRITTER_MAX_DY = 8;
const RAM_MIN_DIST = 9;
const BABUSHKA_MAX_DIST = 22;
const BISON_MIN_DIST = 10;
const BISON_MAX_DIST = 34;
const HUSSAR_MIN_DIST = 14;
const HUSSAR_MAX_DIST = 62;
const HUSSAR_CLUSTER_DIST = 7.5;
const HUSSAR_FWD_CLEARANCE = 3.2;

function evaluateGroundCritterPath(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
  horizDist: number,
): { valid: boolean; clearFront5v: boolean } {
  if (horizDist <= 0.5) {
    return { valid: false, clearFront5v: false };
  }
  const dirX = (enemy.pos.x - active.pos.x) / horizDist;
  const dirZ = (enemy.pos.z - active.pos.z) / horizDist;
  const startFloor = getUnitFloorY(engine, active.pos);
  let prevFloor = startFloor;
  let clearFront5v = true;

  // 1. Check first 8v for immediate water gap and sheer 3+ voxel wall (< 4v for all, < 5v for Bison)
  const frontProbes = [1.5, 3.0, 4.5, 6.0, 7.5];
  for (const probeDist of frontProbes) {
    if (probeDist > horizDist) break;
    const px = active.pos.x + dirX * probeDist;
    const pz = active.pos.z + dirZ * probeDist;
    const offZ = !engine.grid.strip && (pz < 2 || pz >= engine.grid.sizeZ - 2);
    if (px < 2 || px >= engine.grid.sizeX - 2 || offZ) {
      return { valid: false, clearFront5v: false };
    }
    const sy = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
    if (sy <= engine.waterLevel) {
      return { valid: false, clearFront5v: false };
    }
    const wallAtBody =
      engine.grid.isSolid(px, active.pos.y, pz) &&
      engine.grid.isSolid(px, active.pos.y + 1, pz);
    const sheerStep = sy - startFloor >= 3 || sy - prevFloor >= 3;
    if (wallAtBody || sheerStep) {
      if (probeDist < 4.0) {
        return { valid: false, clearFront5v: false };
      }
      if (probeDist <= 5.0) {
        clearFront5v = false;
      }
      // Mid-path wall well before the target blocks walking critters from reaching enemy
      if (horizDist - probeDist > 4.0) {
        return { valid: false, clearFront5v: false };
      }
    }
    prevFloor = sy;
  }

  // 2. Sample 5 points across the remainder of the path toward target
  const remStart = Math.min(8.0, horizDist);
  const remEnd = Math.max(remStart, horizDist - 1.5);
  if (remEnd > remStart + 0.5) {
    const samples = 5;
    for (let i = 1; i <= samples; i++) {
      const d = remStart + ((remEnd - remStart) * i) / samples;
      const px = active.pos.x + dirX * d;
      const pz = active.pos.z + dirZ * d;
      const offZ = !engine.grid.strip && (pz < 2 || pz >= engine.grid.sizeZ - 2);
      if (px < 2 || px >= engine.grid.sizeX - 2 || offZ) {
        return { valid: false, clearFront5v: false };
      }
      const sy = groundYAt(engine, px, pz, prevFloor + PROBE_RISE);
      if (sy <= engine.waterLevel) {
        return { valid: false, clearFront5v: false };
      }
      if (sy - prevFloor >= 3 && horizDist - d > 4.0) {
        return { valid: false, clearFront5v: false };
      }
      prevFloor = sy;
    }
  }

  return { valid: true, clearFront5v };
}

function hasAllyOnCritterCorridor(
  engine: MatchEngine,
  active: UnitState,
  enemy: UnitState,
  horizDist: number,
): boolean {
  if (horizDist <= 2.0) return false;
  const dirX = (enemy.pos.x - active.pos.x) / horizDist;
  const dirZ = (enemy.pos.z - active.pos.z) / horizDist;

  for (const unit of engine.units) {
    if (!unit.alive || unit.id === active.id || unit.teamIndex !== active.teamIndex) continue;
    const ux = unit.pos.x - active.pos.x;
    const uz = unit.pos.z - active.pos.z;
    const proj = ux * dirX + uz * dirZ;
    if (proj < 2.0 || proj > horizDist) continue;
    const perp = Math.abs(ux * -dirZ + uz * dirX);
    if (perp <= 2.2 && Math.abs(unit.pos.y - active.pos.y) <= 3.5) {
      return true;
    }
  }
  return false;
}

export function addFalconCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  diving: boolean,
  terrainLosBlocked: boolean,
  attackerOpenSky: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dist, directYaw } = target;
  const { tactical } = lists;

  // 3b. Carrier Falcon (ammo-gated, Fog-compliant, strong when terrain blocks straight-line LOS)
  if (
    team &&
    !diving &&
    team.ammo.falcon > 0 &&
    dist >= FALCON_MIN_DIST &&
    attackerOpenSky &&
    !hasRoofOverhead(engine.grid, enemy.pos)
  ) {
    const launchOrigin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const climbDir = getAimDirection(directYaw, FALCON_CLIMB_PITCH_RAD);
    const horizDir: Vec3 = { x: Math.sin(directYaw), y: 0, z: Math.cos(directYaw) };
    const falconLaunchClear =
      !raycastVoxels(engine.grid, launchOrigin, horizDir, 2.2).hit &&
      !raycastVoxels(engine.grid, launchOrigin, climbDir, FALCON_CLIMB_CLEARANCE).hit;
    const falconImpact = falconLaunchClear
      ? scoreExplosionImpact(
          engine,
          active,
          enemy.pos,
          WEAPONS.falcon.blastRadius,
          WEAPONS.falcon.maxDamage,
          false,
          'falcon',
          ctx.fortBuildings,
          undefined,
        )
      : null;
    if (falconImpact && falconImpact.enemyDamage > 0 && falconImpact.selfOrAllyPenalty <= 0) {
      const falconScore = terrainLosBlocked
        ? clamp(falconImpact.score - FALCON_AMMO_PENALTY, 0, 72)
        : clamp(falconImpact.score - 20, 0, 38);
      if (falconScore > 0) {
        tactical.push({
          weaponId: 'falcon',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: 0,
          power: 0,
          fuseSeconds: 0,
          homingTarget: { ...enemy.pos },
          preScored: falconScore,
        });
      }
    }
  }
}

export function addHussarCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  diving: boolean,
  terrainLosBlocked: boolean,
  attackerOpenSky: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dist, directYaw } = target;
  const { tactical } = lists;

  // 3c. Winged Hussar (ammo-gated, Fog-compliant, open sky + >= 3v forward clearance)
  if (
    team &&
    !diving &&
    team.ammo.hussar > 0 &&
    dist >= HUSSAR_MIN_DIST &&
    dist <= HUSSAR_MAX_DIST &&
    attackerOpenSky
  ) {
    const fwdOrigin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const fwdDir: Vec3 = { x: Math.sin(directYaw), y: 0, z: Math.cos(directYaw) };
    const fwdClear = !raycastVoxels(engine.grid, fwdOrigin, fwdDir, HUSSAR_FWD_CLEARANCE).hit;
    const launchSurfY = groundYAt(
      engine,
      active.pos.x + fwdDir.x * 2.0,
      active.pos.z + fwdDir.z * 2.0,
      getUnitFloorY(engine, active.pos) + PROBE_RISE,
    );
    if (fwdClear && launchSurfY > engine.waterLevel) {
      const hussarImpact = scoreExplosionImpact(
        engine,
        active,
        enemy.pos,
        WEAPONS.hussar.blastRadius,
        WEAPONS.hussar.maxDamage,
        false,
        'hussar',
        ctx.fortBuildings,
        undefined,
      );
      if (hussarImpact.enemyDamage > 0 && hussarImpact.selfOrAllyPenalty <= 0) {
        let clusteredCount = 0;
        for (const u of engine.units) {
          if (!u.alive || u.frozen || u.teamIndex === active.teamIndex || u.id === enemy.id) continue;
          if (engine.fog.enabled && !engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) {
            continue;
          }
          if (distance3(enemy.pos, u.pos) <= HUSSAR_CLUSTER_DIST) {
            clusteredCount++;
          }
        }
        const nearHazard = hasCliffOrWaterNear(engine, enemy.pos, 5);
        const hussarScore =
          terrainLosBlocked || clusteredCount > 0 || nearHazard
            ? clamp(
                56 +
                  clusteredCount * 12 +
                  (nearHazard ? 6 : 0) +
                  (enemy.hp <= WEAPONS.hussar.maxDamage && enemy.hp >= 45 ? 5 : 0),
                0,
                75,
              )
            : 41;
        tactical.push({
          weaponId: 'hussar',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: 0,
          power: 0,
          fuseSeconds: 0,
          preScored: hussarScore,
        });
      }
    }
  }
}

export function addWalkerCandidates(ctx: PlanContext, target: CandidateTarget, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dy, horizDist, directYaw } = target;
  const { tactical } = lists;

  // 3d. Ground Walkers: Woolly Ram, Babushka Walker, Bison Stampede (ammo-gated, water/wall-safe)
  if (
    team &&
    (team.ammo.ram > 0 || team.ammo.babushka > 0 || team.ammo.bison > 0) &&
    horizDist >= GROUND_CRITTER_MIN_DIST &&
    horizDist <= GROUND_CRITTER_MAX_DIST &&
    Math.abs(dy) <= GROUND_CRITTER_MAX_DY
  ) {
    const pathEval = evaluateGroundCritterPath(engine, active, enemy, horizDist);
    if (pathEval.valid) {
      const allyInCorridor = hasAllyOnCritterCorridor(engine, active, enemy, horizDist);

      if (team.ammo.ram > 0 && horizDist >= RAM_MIN_DIST) {
        const ramImpact = scoreExplosionImpact(
          engine,
          active,
          enemy.pos,
          WEAPONS.ram.blastRadius,
          WEAPONS.ram.maxDamage,
          false,
          'ram',
          ctx.fortBuildings,
          undefined,
        );
        if (ramImpact.enemyDamage > 0 && ramImpact.selfOrAllyPenalty <= 0) {
          const distPenalty = Math.max(0, horizDist - 26) * 0.5;
          const ramScore = clamp(ramImpact.score * 0.56 - 4 - distPenalty, 0, 68);
          if (ramScore > 0) {
            tactical.push({
              weaponId: 'ram',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              preScored: ramScore,
            });
          }
        }
      }

      if (team.ammo.babushka > 0 && horizDist <= BABUSHKA_MAX_DIST && !allyInCorridor) {
        const babImpact = scoreExplosionImpact(
          engine,
          active,
          enemy.pos,
          WEAPONS.babushka.blastRadius,
          WEAPONS.babushka.maxDamage,
          false,
          'babushka',
          ctx.fortBuildings,
          undefined,
        );
        if (babImpact.enemyDamage > 0 && babImpact.selfOrAllyPenalty <= 0) {
          const rangeBonus = horizDist <= 18 ? 3 : 0;
          const babScore = clamp(babImpact.score * 0.57 - 3 + rangeBonus, 0, 64);
          if (babScore > 0) {
            tactical.push({
              weaponId: 'babushka',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              preScored: babScore,
            });
          }
        }
      }

      if (
        team.ammo.bison > 0 &&
        horizDist >= BISON_MIN_DIST &&
        horizDist <= BISON_MAX_DIST &&
        pathEval.clearFront5v &&
        !allyInCorridor
      ) {
        const bisonImpact = scoreExplosionImpact(
          engine,
          active,
          enemy.pos,
          WEAPONS.bison.blastRadius,
          WEAPONS.bison.maxDamage,
          false,
          'bison',
          ctx.fortBuildings,
          undefined,
        );
        if (bisonImpact.enemyDamage > 0 && bisonImpact.selfOrAllyPenalty <= 0) {
          const bisonScore = clamp(bisonImpact.score * 0.95 - 2, 0, 68);
          if (bisonScore > 0) {
            tactical.push({
              weaponId: 'bison',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: 0,
              power: 0,
              fuseSeconds: 0,
              preScored: bisonScore,
            });
          }
        }
      }
    }
  }
}
