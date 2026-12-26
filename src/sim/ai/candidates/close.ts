// Candidate sections 1, 2 and 2b: melee, bat and dynamite; the guns; and what reaches a diver.
import type { MatchEngine } from '../../game/MatchEngine';
import { aimPitchMinFor, FIXED_DT, type UnitState } from '../../game/Types';
import { WEAPONS } from '../../game/Weapons';
import { GRAVITY, runUnderWater } from '../../physics/PhysicsStepper';
import type { CandidateLists, CandidateTarget, PlanContext } from '../PlanTypes';
import { hasSafeRetreatPath } from '../Terrain';
import { LOW_GRAVITY_SCALE, scoreExplosionImpact } from '../Rollouts';
import {
  POKE_RANGE,
  UPPERCUT_RANGE_HORIZ,
  UPPERCUT_DY_MIN,
  UPPERCUT_DY_MAX,
  SHOTGUN_LOS_DIST,
  SMG_LOS_DIST,
  scoreBattleAxeCandidate,
  scorePokeCandidate,
  scoreUppercutCandidate,
  scoreBatCandidate,
  evaluateShotgunCandidate,
  evaluateSmgCandidate,
  evaluateSniperCandidate,
} from '../ShotScoring';
import { SNIPER_MAX_DIST, horizontalDistance } from './shared';
import { DEG_TO_RAD } from '../../core/math';

const POINT_BLANK_DIST = 4.2;
const WAVE1_MELEE_MAX_DIST = 2.7;
const WAVE1_MELEE_MAX_DY = 2.2;
const SNIPER_MIN_DIST = 36;

/** The charge that drops a Depth Charge right on a diver: how far it gets by the time it is as deep. */
function depthChargePower(engine: MatchEngine, active: UnitState, diver: UnitState, pitch: number): number | null {
  const { minSpeed, maxSpeed } = WEAPONS.depth_charge;
  const g = GRAVITY * (engine.lowGravityActive ? LOW_GRAVITY_SCALE : 1);
  const reach = (power: number): number => {
    const v = minSpeed + (maxSpeed - minSpeed) * power;
    const pos = { x: 1.3 * Math.cos(pitch), y: active.pos.y + 0.35 + 1.3 * Math.sin(pitch), z: 0 };
    const shot = { weaponId: 'depth_charge' as const, pos, vel: { x: v * Math.cos(pitch), y: v * Math.sin(pitch), z: 0 } };
    while (pos.y > diver.pos.y) {
      if (pos.y < engine.waterLevel) runUnderWater(shot, engine.waterLevel, FIXED_DT);
      else shot.vel.y -= g * FIXED_DT;
      pos.x += shot.vel.x * FIXED_DT;
      pos.y += shot.vel.y * FIXED_DT;
    }
    return pos.x;
  };
  const dist = horizontalDistance(active.pos, diver.pos);
  if (reach(0) > dist || reach(1) < dist) return null;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    if (reach(mid) < dist) lo = mid;
    else hi = mid;
  }
  return hi;
}

export function addPointBlankCandidates(ctx: PlanContext, target: CandidateTarget, lists: CandidateLists): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dy, dist, horizDist, directYaw, directPitch } = target;
  const { tactical } = lists;

  // 1. Point-blank: Wave 1 Melee (Battle Axe, Poke, Uppercut), Baseball Bat & Dynamite
  if (dist <= WAVE1_MELEE_MAX_DIST && Math.abs(dy) <= WAVE1_MELEE_MAX_DY) {
    if (team && team.ammo.battle_axe > 0) {
      const axeScore = scoreBattleAxeCandidate(engine, active, directYaw);
      if (axeScore > 0) {
        tactical.push({
          weaponId: 'battle_axe',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: 0,
          power: 0,
          fuseSeconds: 0,
          preScored: axeScore,
        });
      }
    }

    if (team && team.ammo.poke > 0 && dist <= POKE_RANGE) {
      const pokeScore = scorePokeCandidate(engine, active, directYaw);
      if (pokeScore > 0) {
        tactical.push({
          weaponId: 'poke',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: 0,
          power: 0,
          fuseSeconds: 0,
          preScored: pokeScore,
        });
      }
    }

    if (
      team &&
      team.ammo.uppercut > 0 &&
      horizDist <= UPPERCUT_RANGE_HORIZ &&
      dy >= UPPERCUT_DY_MIN &&
      dy <= UPPERCUT_DY_MAX
    ) {
      const uppercutScore = scoreUppercutCandidate(engine, active, directYaw);
      if (uppercutScore > 0) {
        tactical.push({
          weaponId: 'uppercut',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: 0,
          power: 0,
          fuseSeconds: 0,
          preScored: uppercutScore,
        });
      }
    }
  }

  if (dist < POINT_BLANK_DIST) {
    if (team && team.ammo.bat > 0) {
      const batScore = scoreBatCandidate(engine, active, directYaw, directPitch);
      if (batScore > 0) {
        tactical.push({
          weaponId: 'bat',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: directPitch,
          power: 0,
          fuseSeconds: 0,
          preScored: batScore,
        });
      }
    }

    if (team && team.ammo.dynamite > 0 && hasSafeRetreatPath(engine, active.pos)) {
      const dynImpact = scoreExplosionImpact(
        engine,
        active,
        active.pos,
        WEAPONS.dynamite.blastRadius,
        WEAPONS.dynamite.maxDamage,
        true,
        'dynamite',
        ctx.fortBuildings,
        undefined,
      );
      const dynScore = dynImpact.score - 4;
      if (dynScore > 0) {
        tactical.push({
          weaponId: 'dynamite',
          targetUnitId: enemy.id,
          aimYaw: directYaw,
          aimPitch: 0,
          power: 0,
          fuseSeconds: WEAPONS.dynamite.defaultFuse,
          preScored: dynScore,
        });
      }
    }
  }
}

/** Returns whether any gun has a clear shot at this ball: the sections from 3 on ask. */
export function addGunCandidates(ctx: PlanContext, target: CandidateTarget, lists: CandidateLists): boolean {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, dist } = target;
  const { tactical } = lists;

  // 2. Clear line-of-sight: Shotgun, SMG & Sniper Rifle
  let hasClearLos = false;
  if (team && team.ammo.shotgun > 0 && dist < SHOTGUN_LOS_DIST && dist > 0.2) {
    const shotgunCand = evaluateShotgunCandidate(engine, active, enemy);
    if (shotgunCand) {
      hasClearLos = true;
      tactical.push(shotgunCand);
    }
  }

  if (team && team.ammo.smg > 0 && dist <= SMG_LOS_DIST && dist > 0.2) {
    const smgCand = evaluateSmgCandidate(engine, active, enemy);
    if (smgCand) {
      hasClearLos = true;
      tactical.push(smgCand);
    }
  }

  // in gun game it may be all you hold, so it serves close up too
  const sniperMin = team?.gunStep !== undefined ? 3 : SNIPER_MIN_DIST;
  if (team && team.ammo.sniper > 0 && dist >= sniperMin && dist <= SNIPER_MAX_DIST) {
    const sniperCand = evaluateSniperCandidate(engine, active, enemy);
    if (sniperCand) {
      hasClearLos = true;
      tactical.push(sniperCand);
    }
  }

  return hasClearLos;
}

export function addDiverCandidates(
  ctx: PlanContext,
  target: CandidateTarget,
  diving: boolean,
  lists: CandidateLists,
): void {
  const { engine, active } = ctx;
  const team = engine.teams[active.teamIndex];
  const { enemy, directYaw } = target;
  const { specialBallistic } = lists;

  // 2b. A diver: Torpedo and Depth Charge. Homing Missile, Falcon and Hussar would only sink.
  if (team && diving) {
    const shot = { targetUnitId: enemy.id, aimYaw: directYaw, fuseSeconds: 0 };
    if (team.ammo.torpedo > 0) {
      for (let deg = -80; deg <= 40; deg += 5) {
        const aimPitch = deg * DEG_TO_RAD;
        if (aimPitch < aimPitchMinFor(engine.grid.strip)) continue;
        specialBallistic.push({ ...shot, weaponId: 'torpedo', aimPitch, power: 1 });
      }
    }
    if (team.ammo.depth_charge > 0) {
      for (const deg of [0, 25, 45, 65]) {
        const aimPitch = deg * DEG_TO_RAD;
        const power = depthChargePower(engine, active, enemy, aimPitch);
        if (power !== null) specialBallistic.push({ ...shot, weaponId: 'depth_charge', aimPitch, power });
      }
    }
  }
}
