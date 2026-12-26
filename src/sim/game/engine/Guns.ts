// Guns: the sniper rifle, the shotgun and the SMG burst, which all hit along the line of aim.
import { clamp, getAimDirection, normalize3, scale3 } from '../../core/math';
import { effectiveHp } from '../../physics/Damage';
import { applyKnockback, rangedPush } from '../../physics/PhysicsStepper';
import { raycastUnits, raycastVoxels } from '../../physics/VoxelRaycast';
import { planarDir } from '../../voxel/StripPlane';
import {
  AIM_PITCH_MAX,
  aimPitchMinFor,
  type ActiveToolState,
  type PlayerInput,
  type TeamState,
  type UnitState,
  type Vec3,
} from '../Types';
import { GUNS, WEAPONS } from '../Weapons';
import {
  applyDirectDamage,
  getProtectedKeepVoxelPredicate,
  processFortDamageResult,
  reconcileFortTerrain,
  revealExplosionToTeams,
  triggerChainReactions,
  triggerExplosion,
} from './Blasts';
import type { EngineCore } from './EngineCore';
import { checkCratePickups, stepCrates, stepMines } from './Items';
import { applyUnitLookAndHeading, stepAllUnits } from './Movement';

const SHOTGUN_RANGE = GUNS.shotgun.range;
const SHOTGUN_LIFT = 0.35;
const SNIPER_RANGE = GUNS.sniper.range;
export const SMG_SHOT_COUNT = 10;
const SMG_SHOT_INTERVAL = 0.08;
const SMG_RANGE = GUNS.smg.range;
const SMG_SPREAD_RAD = 0.032;
export const SMG_RECOIL_PITCH = 0.014;

export function fireSniper(m: EngineCore, active: UnitState, team: TeamState): void {
  const def = WEAPONS.sniper;
  if (Number.isFinite(team.ammo.sniper)) {
    team.ammo.sniper--;
  }

  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const dir = getAimDirection(active.aimYaw, active.aimPitch);
  const voxelHit = raycastVoxels(m.grid, origin, dir, SNIPER_RANGE);
  const unitHit = raycastUnits(m.units, origin, dir, SNIPER_RANGE, active.id);

  const hitUnitFirst =
    unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);
  const traceEnd = hitUnitFirst && unitHit ? unitHit.point : voxelHit.point;

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'sniper',
    pos: { ...origin },
  });
  m.events.push({
    type: 'SNIPER_TRACE',
    from: { ...origin },
    to: { ...traceEnd },
  });
  m.emitQuip(active, 'fire');

  if (hitUnitFirst && unitHit) {
    applyDirectDamage(m, unitHit.unit, def.maxDamage, active.teamIndex, 'sniper');
    if (!unitHit.unit.frozen) {
      const kbDir = normalize3({ x: dir.x, y: dir.y + SHOTGUN_LIFT, z: dir.z });
      applyKnockback(unitHit.unit, scale3(kbDir, rangedPush(m.grid, def.knockbackStrength)));
    }

    const { rubble } = m.grid.carveCrater(
      unitHit.point,
      def.blastRadius,
      getProtectedKeepVoxelPredicate(m),
    );
    reconcileFortTerrain(m, active.teamIndex);
    revealExplosionToTeams(m, unitHit.point, def.blastRadius, active.teamIndex);
    m.events.push({
      type: 'EXPLOSION',
      pos: { ...unitHit.point },
      radius: def.blastRadius,
      maxDamage: Math.round(def.maxDamage * m.damageMultiplier),
      rubble,
    });
    triggerChainReactions(m, unitHit.point, def.blastRadius, active.teamIndex);
  } else if (voxelHit.hit) {
    triggerExplosion(
      m,
      voxelHit.point,
      def.blastRadius,
      def.maxDamage,
      def.knockbackStrength,
      active.teamIndex,
      'sniper',
    );
  }

  m.enterResolving();
}

export function fireShotgun(m: EngineCore, active: UnitState, team: TeamState): void {
  const def = WEAPONS.shotgun;
  if (
    m.shotgunShotsLeft === WEAPONS.shotgun.shotsPerTurn &&
    Number.isFinite(team.ammo.shotgun)
  ) {
    team.ammo.shotgun--;
  }
  const origin: Vec3 = {
    x: active.pos.x,
    y: active.pos.y + 0.35,
    z: active.pos.z,
  };
  const dir = getAimDirection(active.aimYaw, active.aimPitch);
  const voxelHit = raycastVoxels(m.grid, origin, dir, SHOTGUN_RANGE);
  const unitHit = raycastUnits(m.units, origin, dir, SHOTGUN_RANGE, active.id);

  const hitUnitFirst =
    unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);
  const traceEnd = hitUnitFirst && unitHit ? unitHit.point : voxelHit.point;

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'shotgun',
    pos: { ...origin },
  });
  m.events.push({
    type: 'SHOTGUN_TRACE',
    from: { ...origin },
    to: { ...traceEnd },
  });
  if (m.shotgunShotsLeft === WEAPONS.shotgun.shotsPerTurn) {
    m.emitQuip(active, 'fire');
  }

  const activeHpBefore = effectiveHp(active);

  if (hitUnitFirst && unitHit) {
    applyDirectDamage(m, unitHit.unit, def.maxDamage, active.teamIndex, 'shotgun');
    if (!unitHit.unit.frozen) {
      const kbDir = normalize3({ x: dir.x, y: dir.y + SHOTGUN_LIFT, z: dir.z });
      applyKnockback(unitHit.unit, scale3(kbDir, rangedPush(m.grid, def.knockbackStrength)));
    }

    const { rubble } = m.grid.carveCrater(
      unitHit.point,
      def.blastRadius,
      getProtectedKeepVoxelPredicate(m),
    );
    reconcileFortTerrain(m, active.teamIndex);
    revealExplosionToTeams(m, unitHit.point, def.blastRadius, active.teamIndex);
    m.events.push({
      type: 'EXPLOSION',
      pos: { ...unitHit.point },
      radius: def.blastRadius,
      maxDamage: Math.round(def.maxDamage * m.damageMultiplier),
      rubble,
    });
    triggerChainReactions(m, unitHit.point, def.blastRadius, active.teamIndex);
  } else if (voxelHit.hit) {
    triggerExplosion(
      m,
      voxelHit.point,
      def.blastRadius,
      def.maxDamage,
      def.knockbackStrength,
      active.teamIndex,
      'shotgun',
    );
  }

  m.shotgunShotsLeft = Math.max(0, m.shotgunShotsLeft - 1);
  const selfDamaged = effectiveHp(active) < activeHpBefore || !active.alive;
  if (selfDamaged) {
    m.activeUnitDamagedThisTurn = true;
  }

  if (m.shotgunShotsLeft === 1 && !selfDamaged) {
    m.selectedWeapon = 'shotgun';
    m.shotgunPendingSecondShot = true;
  } else {
    m.shotgunPendingSecondShot = false;
  }

  m.enterResolving();
}

export function stepSmg(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'smg' }>,
  input: PlayerInput,
  dt: number,
): void {
  applyUnitLookAndHeading(m, active, input, dt, false);

  const activeHpBefore = effectiveHp(active);
  const unitStep = stepAllUnits(m, { x: 0, z: 0 }, false, dt);
  stepCrates(m, dt);
  checkCratePickups(m);
  stepMines(m, dt, true);

  const activeDamaged = unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
  if (activeDamaged) {
    m.activeTool = null;
    m.activeUnitDamagedThisTurn = true;
    m.enterResolving();
    return;
  }

  const def = WEAPONS.smg;
  tool.shotCooldown -= dt;
  while (tool.shotsRemaining > 0 && tool.shotCooldown <= 0) {
    const origin: Vec3 = {
      x: active.pos.x,
      y: active.pos.y + 0.35,
      z: active.pos.z,
    };
    const jitterYaw = (m.rng() * 2 - 1) * SMG_SPREAD_RAD;
    const jitterPitch = (m.rng() * 2 - 1) * SMG_SPREAD_RAD;
    // Side View: the yaw jitter would drift the ray off the plane and miss balls it visibly crosses.
    const shotDir = planarDir(
      m.grid,
      getAimDirection(
        active.aimYaw + jitterYaw,
        clamp(active.aimPitch + jitterPitch, aimPitchMinFor(m.grid.strip), AIM_PITCH_MAX),
      ),
    );

    const voxelHit = raycastVoxels(m.grid, origin, shotDir, SMG_RANGE);
    const unitHit = raycastUnits(m.units, origin, shotDir, SMG_RANGE, active.id);

    const hitUnitFirst =
      unitHit !== null && (!voxelHit.hit || unitHit.distance <= voxelHit.distance);
    const traceEnd = hitUnitFirst && unitHit ? unitHit.point : voxelHit.point;

    m.events.push({
      type: 'SMG_TRACE',
      from: { ...origin },
      to: { ...traceEnd },
    });

    if (hitUnitFirst && unitHit) {
      applyDirectDamage(m, unitHit.unit, def.maxDamage, active.teamIndex, 'smg');
      if (!unitHit.unit.frozen) {
        const kbDir = normalize3({ x: shotDir.x, y: shotDir.y + 0.25, z: shotDir.z });
        applyKnockback(unitHit.unit, scale3(kbDir, rangedPush(m.grid, def.knockbackStrength)));
      }
      triggerChainReactions(m, unitHit.point, def.blastRadius, active.teamIndex);
    } else if (voxelHit.hit) {
      m.grid.carveCrater(
        voxelHit.point,
        def.blastRadius,
        getProtectedKeepVoxelPredicate(m),
      );
      if (m.fortSystem) {
        const dmg = Math.round(def.maxDamage * m.damageMultiplier);
        const fortRes = m.fortSystem.onVoxelDamage(voxelHit.voxel, dmg, 'smg', m.grid);
        processFortDamageResult(m, fortRes, active.teamIndex);
      }
      revealExplosionToTeams(m, voxelHit.point, def.blastRadius, active.teamIndex);
      triggerChainReactions(m, voxelHit.point, def.blastRadius, active.teamIndex);
    }

    active.aimPitch = clamp(
      active.aimPitch + SMG_RECOIL_PITCH,
      aimPitchMinFor(m.grid.strip),
      AIM_PITCH_MAX,
    );
    tool.shotsRemaining--;
    tool.shotsFired++;
    tool.shotCooldown += SMG_SHOT_INTERVAL;

    if (!active.alive || effectiveHp(active) < activeHpBefore) {
      m.activeTool = null;
      m.activeUnitDamagedThisTurn = true;
      m.enterResolving();
      return;
    }
  }

  if (tool.shotsRemaining <= 0) {
    m.activeTool = null;
    m.enterResolving();
  }
}
