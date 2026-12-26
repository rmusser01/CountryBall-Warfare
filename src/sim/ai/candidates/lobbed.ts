// Candidate sections 5 to 9: mortar, the thrown weapons, bazooka, grenade and cluster bomb.
import { GAS_CLOUD_RADIUS } from '../../game/HazardSystem';
import { WEAPONS } from '../../game/Weapons';
import { clamp, distance3 } from '../../core/math';
import type { CandidateLists, CandidateTarget, PlanContext } from '../PlanTypes';
import {
  DEG_TO_RAD,
  SAMPLE_PITCHES_DEG,
  SAMPLE_POWERS,
  MORTAR_SAMPLE_PITCHES_DEG,
  MORTAR_SAMPLE_POWERS,
  SUPER_GRENADE_PITCHES_DEG,
  SUPER_GRENADE_POWERS,
  THROWABLE_MAX_HORIZ_DIST,
  pickNearestFuses,
} from './shared';

const HAZARD_THROWABLE_TARGET_MIN_DIST = 12.0;
const STICKY_CLAY_MIN_DIST = 9.0;
const MOLOTOV_PITCHES_DEG = [30, 50] as const;
const MOLOTOV_POWERS = [0.45, 0.7, 0.92] as const;
const MUSTARD_PITCHES_DEG = [30, 50] as const;
const MUSTARD_POWERS = [0.55, 0.85] as const;
const MUSTARD_FUSES = [2, 3] as const;
const STICKY_PITCHES_DEG = [25, 45, 62] as const;
const STICKY_POWERS = [0.45, 0.7, 0.92] as const;
const MORTAR_MIN_HORIZ_DIST = 42;
const CLUSTER_EXPLOSIVE_NEARBY_DIST = 8;

export function addMortarCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  ti: number,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, horizDist } = target;
  const { specialBallistic } = lists;

  // 5. High-arc Mortar (long-range or primary target)
  if (team && team.ammo.mortar > 0 && (horizDist > MORTAR_MIN_HORIZ_DIST || ti === 0)) {
    const mrtDef = WEAPONS.mortar;
    for (const pitchDeg of MORTAR_SAMPLE_PITCHES_DEG) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of MORTAR_SAMPLE_POWERS) {
        const speed = mrtDef.minSpeed + (mrtDef.maxSpeed - mrtDef.minSpeed) * power;
        const estFlight = clamp(horizDist / (speed * cosP), 0.3, 5.2);
        const compX = enemy.pos.x - 0.5 * engine.wind.x * mrtDef.windFactor * estFlight * estFlight;
        const compZ = enemy.pos.z - 0.5 * engine.wind.z * mrtDef.windFactor * estFlight * estFlight;
        const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

        specialBallistic.push({
          weaponId: 'mortar',
          targetUnitId: enemy.id,
          aimYaw: yaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: 0,
        });
      }
    }
  }
}

export function addSuperGrenadeCandidates(ctx: PlanContext, target: CandidateTarget, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, directYaw } = target;
  const { specialBallistic } = lists;

  // 6. Clustered visible enemies (>= 1 other visible enemy within 8 voxels): Holy Hand Grenade & Banana Bomb
  if (team && (team.ammo.holy_grenade > 0 || team.ammo.banana > 0)) {
    const clusteredNearbyEnemy = engine.units.find(
      (u) =>
        u.alive &&
        !u.frozen &&
        u.teamIndex !== active.teamIndex &&
        u.id !== enemy.id &&
        (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
        distance3(enemy.pos, u.pos) <= CLUSTER_EXPLOSIVE_NEARBY_DIST,
    );
    if (clusteredNearbyEnemy) {
      if (team.ammo.holy_grenade > 0) {
        for (const pitchDeg of SUPER_GRENADE_PITCHES_DEG) {
          const pitchRad = pitchDeg * DEG_TO_RAD;
          for (const power of SUPER_GRENADE_POWERS) {
            specialBallistic.push({
              weaponId: 'holy_grenade',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: pitchRad,
              power,
              fuseSeconds: WEAPONS.holy_grenade.defaultFuse,
            });
          }
        }
      }
      if (team.ammo.banana > 0) {
        for (const pitchDeg of SUPER_GRENADE_PITCHES_DEG) {
          const pitchRad = pitchDeg * DEG_TO_RAD;
          for (const power of SUPER_GRENADE_POWERS) {
            specialBallistic.push({
              weaponId: 'banana',
              targetUnitId: enemy.id,
              aimYaw: directYaw,
              aimPitch: pitchRad,
              power,
              fuseSeconds: WEAPONS.banana.defaultFuse,
            });
          }
        }
      }
    }
  }
}

export function addThrowableCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  ti: number,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dist, horizDist, directYaw } = target;
  const { specialBallistic } = lists;

  // 6b. Safe-range Wave 1 Throwables: Molotov, Mustard Gas, Sticky Clay (top target, reachable range)
  if (team && ti === 0 && horizDist <= THROWABLE_MAX_HORIZ_DIST) {
    if (team.ammo.molotov > 0 && dist >= HAZARD_THROWABLE_TARGET_MIN_DIST) {
      const molDef = WEAPONS.molotov;
      for (const pitchDeg of MOLOTOV_PITCHES_DEG) {
        const pitchRad = pitchDeg * DEG_TO_RAD;
        const cosP = Math.max(0.2, Math.cos(pitchRad));
        for (const power of MOLOTOV_POWERS) {
          const speed = molDef.minSpeed + (molDef.maxSpeed - molDef.minSpeed) * power;
          const estFlight = clamp(horizDist / (speed * cosP), 0.3, 3.8);
          const compX =
            enemy.pos.x - 0.5 * engine.wind.x * molDef.windFactor * estFlight * estFlight;
          const compZ =
            enemy.pos.z - 0.5 * engine.wind.z * molDef.windFactor * estFlight * estFlight;
          const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);
          specialBallistic.push({
            weaponId: 'molotov',
            targetUnitId: enemy.id,
            aimYaw: yaw,
            aimPitch: pitchRad,
            power,
            fuseSeconds: 0,
          });
        }
      }
    }

    if (team.ammo.mustard_gas > 0 && dist >= HAZARD_THROWABLE_TARGET_MIN_DIST) {
      const hasUnpoisonedInZone =
        !enemy.poisoned ||
        engine.units.some(
          (u) =>
            u.alive &&
            !u.frozen &&
            u.teamIndex !== active.teamIndex &&
            !u.poisoned &&
            (!engine.fog.enabled || engine.fog.isUnitVisibleToTeam(active.teamIndex, u)) &&
            distance3(enemy.pos, u.pos) <= GAS_CLOUD_RADIUS,
        );
      if (hasUnpoisonedInZone) {
        for (const pitchDeg of MUSTARD_PITCHES_DEG) {
          const pitchRad = pitchDeg * DEG_TO_RAD;
          for (const power of MUSTARD_POWERS) {
            for (const fuse of MUSTARD_FUSES) {
              specialBallistic.push({
                weaponId: 'mustard_gas',
                targetUnitId: enemy.id,
                aimYaw: directYaw,
                aimPitch: pitchRad,
                power,
                fuseSeconds: fuse,
              });
            }
          }
        }
      }
    }

    if (team.ammo.sticky_clay > 0 && dist >= STICKY_CLAY_MIN_DIST) {
      const stkDef = WEAPONS.sticky_clay;
      for (const pitchDeg of STICKY_PITCHES_DEG) {
        const pitchRad = pitchDeg * DEG_TO_RAD;
        const cosP = Math.max(0.2, Math.cos(pitchRad));
        for (const power of STICKY_POWERS) {
          const speed = stkDef.minSpeed + (stkDef.maxSpeed - stkDef.minSpeed) * power;
          const estFlight = clamp(horizDist / (speed * cosP), 0.3, 4.0);
          const fuse = estFlight < 2.5 ? 2 : 3;
          specialBallistic.push({
            weaponId: 'sticky_clay',
            targetUnitId: enemy.id,
            aimYaw: directYaw,
            aimPitch: pitchRad,
            power,
            fuseSeconds: fuse,
          });
        }
      }
    }
  }
}

export function addBazookaCandidates(ctx: PlanContext, target: CandidateTarget, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, horizDist } = target;
  const { ballistic } = lists;

  // 7. Ballistic candidates: Bazooka (with wind lead)
  if (team && team.ammo.bazooka > 0) {
    const bazDef = WEAPONS.bazooka;
    for (const pitchDeg of SAMPLE_PITCHES_DEG) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of SAMPLE_POWERS) {
        const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
        const estFlight = clamp(
          horizDist / (speed * cosP),
          0.15,
          engine.lowGravityActive ? 6.5 : 3.8,
        );
        const compX = enemy.pos.x - 0.5 * engine.wind.x * bazDef.windFactor * estFlight * estFlight;
        const compZ = enemy.pos.z - 0.5 * engine.wind.z * bazDef.windFactor * estFlight * estFlight;
        const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);

        ballistic.push({
          weaponId: 'bazooka',
          targetUnitId: enemy.id,
          aimYaw: yaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: 0,
        });
      }
    }
  }
}

export function addGrenadeCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  ti: number,
  lists: CandidateLists,
): void {
  const { engine, active, targets } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, horizDist, directYaw } = target;
  const { ballistic } = lists;

  // 8. Ballistic candidates: Grenade (no wind, bounces, fuses 2/3/4s)
  if (team && team.ammo.grenade > 0 && ti < 2) {
    const grnDef = WEAPONS.grenade;
    const fuseCount = targets.length === 1 ? 3 : ti === 0 ? 2 : 1;
    for (const pitchDeg of SAMPLE_PITCHES_DEG) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of SAMPLE_POWERS) {
        const speed = grnDef.minSpeed + (grnDef.maxSpeed - grnDef.minSpeed) * power;
        const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
        const fuses = pickNearestFuses(estFlight, fuseCount);
        for (const fuse of fuses) {
          ballistic.push({
            weaponId: 'grenade',
            targetUnitId: enemy.id,
            aimYaw: directYaw,
            aimPitch: pitchRad,
            power,
            fuseSeconds: fuse,
          });
        }
      }
    }
  }
}

export function addClusterCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  ti: number,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, horizDist, directYaw } = target;
  const { ballistic } = lists;

  // 9. Ballistic candidates: Cluster Bomb (if ammo > 0)
  if (team && team.ammo.cluster > 0 && ti < 2) {
    const clsDef = WEAPONS.cluster;
    const pitches = ti === 0 ? ([30, 45, 60, 72] as const) : ([30, 45, 60] as const);
    for (const pitchDeg of pitches) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of SAMPLE_POWERS) {
        const speed = clsDef.minSpeed + (clsDef.maxSpeed - clsDef.minSpeed) * power;
        const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
        const [fuse] = pickNearestFuses(estFlight, 1);
        ballistic.push({
          weaponId: 'cluster',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: fuse,
        });
      }
    }
  }
}
