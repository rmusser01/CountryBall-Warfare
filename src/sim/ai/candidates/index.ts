// The shots the computer player weighs this turn. The numbered sections are one function each, grouped
// by weapon family; the order they are called in here is the order of the candidates, and the planner
// only looks at so many.
import { isSubmerged } from '../../physics/Shoes';
import { AIM_PITCH_MAX, aimPitchMinFor } from '../../game/Types';
import { hasRoofOverhead } from '../../voxel/VoxelGrid';
import { clamp } from '../../core/math';
import type { Candidate, CandidateLists, CandidateTarget, PlanContext } from '../PlanTypes';
import { hasBlockedTerrainLos } from '../Terrain';
import { addUtilityCandidates } from './tactical';
import { addPointBlankCandidates, addGunCandidates, addDiverCandidates } from './close';
import { addHomingCandidates, addAirstrikeCandidates, addNapalmCandidates } from './sky';
import { addFalconCandidates, addHussarCandidates, addWalkerCandidates } from './critters';
import {
  addMortarCandidates,
  addSuperGrenadeCandidates,
  addThrowableCandidates,
  addBazookaCandidates,
  addGrenadeCandidates,
  addClusterCandidates,
} from './lobbed';
import { addSiegeCandidates } from './siege';
import { buildSuperCandidates } from './supers';

export const ROLLOUTS_PER_TICK = 8;
export const MAX_THINK_TICKS = 20;
export const MAX_CANDIDATES = MAX_THINK_TICKS * ROLLOUTS_PER_TICK;

/** Every shot worth a look, the likely good ones first: the planner runs out of time for the rest. */
export function buildCandidateQueue(ctx: PlanContext): Candidate[] {
  const { engine, active, targets } = ctx;
  const tactical: Candidate[] = [];
  const specialBallistic: Candidate[] = [];
  const siegeBallistic: Candidate[] = [];
  const ballistic: Candidate[] = [];
  const lists: CandidateLists = { tactical, specialBallistic, siegeBallistic, ballistic };

  // 0
  addUtilityCandidates(ctx, lists);
  tactical.push(...buildSuperCandidates(ctx));

  // 1 to 9, for one ball after another
  for (let ti = 0; ti < targets.length; ti++) {
    const enemy = targets[ti].unit;
    const dx = enemy.pos.x - active.pos.x;
    const dy = enemy.pos.y - active.pos.y;
    const dz = enemy.pos.z - active.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    const horizDist = Math.hypot(dx, dz);
    const directYaw = Math.atan2(dx, dz);
    const directPitch = clamp(
      Math.atan2(dy, Math.max(0.05, horizDist)),
      aimPitchMinFor(engine.grid.strip),
      AIM_PITCH_MAX,
    );

    const target: CandidateTarget = { enemy, dy, dist, horizDist, directYaw, directPitch };

    addPointBlankCandidates(ctx, target, lists);
    const hasClearLos = addGunCandidates(ctx, target, lists);
    const diving = isSubmerged(enemy, engine.waterLevel);
    addDiverCandidates(ctx, target, diving, lists);
    addHomingCandidates(ctx, target, diving, hasClearLos, lists);
    const terrainLosBlocked = hasBlockedTerrainLos(engine, active, enemy);
    const attackerOpenSky = !hasRoofOverhead(engine.grid, active.pos);
    addFalconCandidates(ctx, target, diving, terrainLosBlocked, attackerOpenSky, lists);
    addHussarCandidates(ctx, target, diving, terrainLosBlocked, attackerOpenSky, lists);
    addWalkerCandidates(ctx, target, lists);
    addAirstrikeCandidates(ctx, target, hasClearLos, lists);
    addNapalmCandidates(ctx, target, hasClearLos, lists);
    addMortarCandidates(ctx, target, ti, lists);
    addSuperGrenadeCandidates(ctx, target, lists);
    addThrowableCandidates(ctx, target, ti, lists);
    addBazookaCandidates(ctx, target, lists);
    addGrenadeCandidates(ctx, target, ti, lists);
    addClusterCandidates(ctx, target, ti, lists);
  }

  // 10a to 10g
  addSiegeCandidates(ctx, lists);

  if (siegeBallistic.length === 0) {
    return tactical.concat(specialBallistic, ballistic).slice(0, MAX_CANDIDATES);
  }
  return tactical.concat(specialBallistic, siegeBallistic, ballistic).slice(0, MAX_CANDIDATES);
}
