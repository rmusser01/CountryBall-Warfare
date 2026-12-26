// Candidate sections 10a to 10g: shots at Forts buildings, aimed where their outside shows.
import type { Vec3 } from '../../game/Types';
import { WEAPONS } from '../../game/Weapons';
import { raycastVoxels } from '../../physics/VoxelRaycast';
import { hasRoofOverhead } from '../../voxel/VoxelGrid';
import { DEG_TO_RAD, clamp, getAimDirection } from '../../core/math';
import type { CandidateLists, PlanContext, SiegeTarget } from '../PlanTypes';
import { scoreExplosionImpact } from '../Rollouts';
import { SHOTGUN_LOS_DIST, SMG_LOS_DIST, evaluateBuildingHitscanCandidate } from '../ShotScoring';
import {
  SAMPLE_PITCHES_DEG,
  SAMPLE_POWERS,
  MORTAR_SAMPLE_PITCHES_DEG,
  MORTAR_SAMPLE_POWERS,
  SUPER_GRENADE_PITCHES_DEG,
  SUPER_GRENADE_POWERS,
  THROWABLE_MAX_HORIZ_DIST,
  SNIPER_MAX_DIST,
  HOMING_LAUNCH_PITCH_RAD,
  HOMING_LAUNCH_POWER,
  HOMING_AMMO_PENALTY,
  FALCON_AMMO_PENALTY,
  FALCON_MIN_DIST,
  FALCON_CLIMB_PITCH_RAD,
  FALCON_CLIMB_CLEARANCE,
  pickNearestFuses,
  isHomingLaunchBlocked,
} from './shared';

function addSiegeGuns(ctx: PlanContext, site: SiegeTarget, lists: CandidateLists): boolean {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { sb, dist } = site;
  const { tactical } = lists;

  // 10a. Hitscan LOS against exposed exterior masonry (Shotgun, SMG, Sniper)
  let hasClearBuildingLos = false;
  if (team.ammo.shotgun > 0 && dist < SHOTGUN_LOS_DIST && dist > 0.5) {
    const shotCand = evaluateBuildingHitscanCandidate(engine, active, sb, 'shotgun', ctx.fortBuildings);
    if (shotCand) {
      hasClearBuildingLos = true;
      tactical.push(shotCand);
    }
  }
  if (team.ammo.smg > 0 && dist <= SMG_LOS_DIST && dist > 0.5) {
    const smgCand = evaluateBuildingHitscanCandidate(engine, active, sb, 'smg', ctx.fortBuildings);
    if (smgCand) {
      hasClearBuildingLos = true;
      tactical.push(smgCand);
    }
  }
  if (team.ammo.sniper > 0 && dist >= 12 && dist <= SNIPER_MAX_DIST) {
    const sniperCand = evaluateBuildingHitscanCandidate(engine, active, sb, 'sniper', ctx.fortBuildings);
    if (sniperCand) {
      hasClearBuildingLos = true;
      tactical.push(sniperCand);
    }
  }

  return hasClearBuildingLos;
}

function addSiegeHomingAndFalcon(
  ctx: PlanContext,
  site: SiegeTarget,
  hasClearBuildingLos: boolean,
  attackerOpenSky: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { b, aimPos, dist, directYaw } = site;
  const { tactical } = lists;

  // 10b. Homing Missile & Carrier Falcon onto exposed building parapet
  const homingPos: Vec3 = {
    x: aimPos.x,
    y: Math.max(aimPos.y, b.bounds.maxY + 0.5),
    z: aimPos.z,
  };
  if (
    team.ammo.homing > 0 &&
    !hasClearBuildingLos &&
    attackerOpenSky &&
    !isHomingLaunchBlocked(engine, active, directYaw)
  ) {
    const homingImpact = scoreExplosionImpact(
      engine,
      active,
      homingPos,
      WEAPONS.homing.blastRadius,
      WEAPONS.homing.maxDamage,
      false,
      'homing',
      ctx.fortBuildings,
      undefined,
    );
    const homingScore = homingImpact.score - HOMING_AMMO_PENALTY;
    if (homingImpact.enemyDamage > 0 && homingImpact.selfOrAllyPenalty <= 0 && homingScore > 0) {
      tactical.push({
        weaponId: 'homing',
        targetUnitId: '',
        aimYaw: directYaw,
        aimPitch: HOMING_LAUNCH_PITCH_RAD,
        power: HOMING_LAUNCH_POWER,
        fuseSeconds: 0,
        homingTarget: homingPos,
        preScored: homingScore,
      });
    }
  }

  if (team.ammo.falcon > 0 && dist >= FALCON_MIN_DIST && attackerOpenSky) {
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
    if (falconLaunchClear) {
      const falconImpact = scoreExplosionImpact(
        engine,
        active,
        homingPos,
        WEAPONS.falcon.blastRadius,
        WEAPONS.falcon.maxDamage,
        false,
        'falcon',
        ctx.fortBuildings,
        undefined,
      );
      if (falconImpact.enemyDamage > 0 && falconImpact.selfOrAllyPenalty <= 0) {
        const falconScore = Math.max(0, falconImpact.score - FALCON_AMMO_PENALTY);
        if (falconScore > 0) {
          tactical.push({
            weaponId: 'falcon',
            targetUnitId: '',
            aimYaw: directYaw,
            aimPitch: 0,
            power: 0,
            fuseSeconds: 0,
            homingTarget: homingPos,
            preScored: falconScore,
          });
        }
      }
    }
  }
}

function addSiegeStrikes(
  ctx: PlanContext,
  site: SiegeTarget,
  attackerOpenSky: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { b, directYaw } = site;
  const { tactical } = lists;

  // 10c. Airstrike & Napalm Strike across building roof
  const roofCenter: Vec3 = {
    x: (b.bounds.minX + b.bounds.maxX + 1) * 0.5,
    y: b.bounds.maxY + 1,
    z: (b.bounds.minZ + b.bounds.maxZ + 1) * 0.5,
  };
  if (team.ammo.airstrike > 0) {
    const driftT = 1.9;
    const compTarget: Vec3 = {
      x: clamp(
        roofCenter.x - 0.5 * engine.wind.x * WEAPONS.airstrike.windFactor * driftT * driftT,
        4,
        engine.grid.sizeX - 4,
      ),
      y: roofCenter.y,
      z: clamp(
        roofCenter.z - 0.5 * engine.wind.z * WEAPONS.airstrike.windFactor * driftT * driftT,
        4,
        engine.grid.sizeZ - 4,
      ),
    };
    tactical.push({
      weaponId: 'airstrike',
      targetUnitId: '',
      aimYaw: directYaw,
      aimPitch: 0.2,
      power: 0,
      fuseSeconds: 0,
      airstrikeTarget: compTarget,
      airstrikeSweepYaw: directYaw,
    });
  }

  if (team.ammo.napalm_strike > 0 && attackerOpenSky) {
    const dropH = Math.max(4, engine.grid.sizeY - 2 - roofCenter.y);
    const driftT = (-6 + Math.sqrt(36 + 64 * dropH)) / 32;
    const wf = WEAPONS.napalm_strike.windFactor;
    const compTarget: Vec3 = {
      x: clamp(
        roofCenter.x - 0.5 * engine.wind.x * wf * driftT * driftT,
        4,
        engine.grid.sizeX - 4,
      ),
      y: roofCenter.y,
      z: clamp(
        roofCenter.z - 0.5 * engine.wind.z * wf * driftT * driftT,
        4,
        engine.grid.sizeZ - 4,
      ),
    };
    tactical.push({
      weaponId: 'napalm_strike',
      targetUnitId: '',
      aimYaw: directYaw,
      aimPitch: 0.2,
      power: 0,
      fuseSeconds: 0,
      airstrikeTarget: compTarget,
      airstrikeSweepYaw: directYaw,
    });
  }
}

function addSiegeMortar(ctx: PlanContext, site: SiegeTarget, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { aimPos, horizDist } = site;
  const { specialBallistic } = lists;

  // 10d. Mortar onto exterior parapet
  if (team.ammo.mortar > 0) {
    const mrtDef = WEAPONS.mortar;
    for (const pitchDeg of MORTAR_SAMPLE_PITCHES_DEG) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of MORTAR_SAMPLE_POWERS) {
        const speed = mrtDef.minSpeed + (mrtDef.maxSpeed - mrtDef.minSpeed) * power;
        const estFlight = clamp(horizDist / (speed * cosP), 0.3, 5.2);
        const compX = aimPos.x - 0.5 * engine.wind.x * mrtDef.windFactor * estFlight * estFlight;
        const compZ = aimPos.z - 0.5 * engine.wind.z * mrtDef.windFactor * estFlight * estFlight;
        const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);
        specialBallistic.push({
          weaponId: 'mortar',
          targetUnitId: '',
          aimYaw: yaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: 0,
        });
      }
    }
  }
}

function addSiegeSuperGrenades(ctx: PlanContext, site: SiegeTarget, bi: number, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { b, horizDist, directYaw } = site;
  const { specialBallistic } = lists;

  // 10e. Holy Grenade / Banana Bomb for high-priority Wonders & Keeps within throw range
  if (
    bi === 0 &&
    horizDist <= THROWABLE_MAX_HORIZ_DIST &&
    (b.kind === 'wonder' || b.kind === 'keep')
  ) {
    if (team.ammo.holy_grenade > 0) {
      for (const pitchDeg of SUPER_GRENADE_PITCHES_DEG) {
        const pitchRad = pitchDeg * DEG_TO_RAD;
        for (const power of SUPER_GRENADE_POWERS) {
          specialBallistic.push({
            weaponId: 'holy_grenade',
            targetUnitId: '',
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
            targetUnitId: '',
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

function addSiegeBazooka(ctx: PlanContext, site: SiegeTarget, bi: number, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { aimPos, horizDist } = site;
  const { siegeBallistic } = lists;

  // 10f. Bazooka sweep onto exterior parapet (wind-compensated)
  if (team.ammo.bazooka > 0) {
    const bazDef = WEAPONS.bazooka;
    const pitches = bi === 0 ? SAMPLE_PITCHES_DEG : ([30, 45, 60] as const);
    const powers = bi === 0 ? SAMPLE_POWERS : ([0.45, 0.7, 0.95] as const);
    for (const pitchDeg of pitches) {
      const pitchRad = pitchDeg * DEG_TO_RAD;
      const cosP = Math.max(0.2, Math.cos(pitchRad));
      for (const power of powers) {
        const speed = bazDef.minSpeed + (bazDef.maxSpeed - bazDef.minSpeed) * power;
        const estFlight = clamp(
          horizDist / (speed * cosP),
          0.15,
          engine.lowGravityActive ? 6.5 : 3.8,
        );
        const compX = aimPos.x - 0.5 * engine.wind.x * bazDef.windFactor * estFlight * estFlight;
        const compZ = aimPos.z - 0.5 * engine.wind.z * bazDef.windFactor * estFlight * estFlight;
        const yaw = Math.atan2(compX - active.pos.x, compZ - active.pos.z);
        siegeBallistic.push({
          weaponId: 'bazooka',
          targetUnitId: '',
          aimYaw: yaw,
          aimPitch: pitchRad,
          power,
          fuseSeconds: 0,
        });
      }
    }
  }
}

function addSiegeBombs(ctx: PlanContext, site: SiegeTarget, bi: number, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { horizDist, directYaw } = site;
  const { siegeBallistic } = lists;

  // 10g. Grenade & Cluster onto exterior parapet (when in throw range)
  if (bi === 0 && horizDist <= THROWABLE_MAX_HORIZ_DIST) {
    if (team.ammo.grenade > 0) {
      const grnDef = WEAPONS.grenade;
      for (const pitchDeg of [30, 45, 60] as const) {
        const pitchRad = pitchDeg * DEG_TO_RAD;
        const cosP = Math.max(0.2, Math.cos(pitchRad));
        for (const power of [0.45, 0.7, 0.95] as const) {
          const speed = grnDef.minSpeed + (grnDef.maxSpeed - grnDef.minSpeed) * power;
          const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
          const [fuse] = pickNearestFuses(estFlight, 1);
          siegeBallistic.push({
            weaponId: 'grenade',
            targetUnitId: '',
            aimYaw: directYaw,
            aimPitch: pitchRad,
            power,
            fuseSeconds: fuse,
          });
        }
      }
    }
    if (team.ammo.cluster > 0) {
      const clsDef = WEAPONS.cluster;
      for (const pitchDeg of [30, 45, 60] as const) {
        const pitchRad = pitchDeg * DEG_TO_RAD;
        const cosP = Math.max(0.2, Math.cos(pitchRad));
        for (const power of [0.45, 0.7, 0.95] as const) {
          const speed = clsDef.minSpeed + (clsDef.maxSpeed - clsDef.minSpeed) * power;
          const estFlight = clamp(horizDist / (speed * cosP), 1.5, 4.5);
          const [fuse] = pickNearestFuses(estFlight, 1);
          siegeBallistic.push({
            weaponId: 'cluster',
            targetUnitId: '',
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

/** Sections 10a to 10g against the two buildings that matter most. */
export function addSiegeCandidates(ctx: PlanContext, lists: CandidateLists): void {
  const { engine, active, buildings } = ctx;
  const team = engine.teams[active.teamIndex];

  // 10. Forts Mode siege targets (Fog-compliant exterior parapet aim points)
  if (team && buildings.length > 0) {
    const attackerOpenSky = !hasRoofOverhead(engine.grid, active.pos);
    const maxSiegeTargets = Math.min(2, buildings.length);

    for (let bi = 0; bi < maxSiegeTargets; bi++) {
      const sb = buildings[bi];
      const b = sb.building;
      const aimPos = sb.aimPoint;
      const dx = aimPos.x - active.pos.x;
      const dy = aimPos.y - active.pos.y;
      const dz = aimPos.z - active.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      const horizDist = Math.hypot(dx, dz);
      const directYaw = Math.atan2(dx, dz);

      const site: SiegeTarget = { sb, b, aimPos, dist, horizDist, directYaw };
      const hasClearBuildingLos = addSiegeGuns(ctx, site, lists);
      addSiegeHomingAndFalcon(ctx, site, hasClearBuildingLos, attackerOpenSky, lists);
      addSiegeStrikes(ctx, site, attackerOpenSky, lists);
      addSiegeMortar(ctx, site, lists);
      addSiegeSuperGrenades(ctx, site, bi, lists);
      addSiegeBazooka(ctx, site, bi, lists);
      addSiegeBombs(ctx, site, bi, lists);
    }
  }
}
