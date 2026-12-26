// Close quarters: the bat, uppercut, poke and battle axe, and the dynamite and mine a ball drops at its feet.
import { getAimDirection, normalize3, scale3 } from '../../core/math';
import { effectiveHp } from '../../physics/Damage';
import { applyKnockback } from '../../physics/PhysicsStepper';
import { raycastVoxels } from '../../physics/VoxelRaycast';
import { UNIT_COLLISION_RADIUS, type TeamState, type UnitState, type Vec3 } from '../Types';
import { WEAPONS } from '../Weapons';
import {
  applyDirectDamage,
  getProtectedKeepVoxelPredicate,
  processFortDamageResult,
  revealExplosionToTeams,
} from './Blasts';
import type { EngineCore } from './EngineCore';
import { MINE_FUSE_TIME, MINE_RADIUS } from './Items';
import { addProjectile, DYNAMITE_RADIUS } from './Projectiles';

const BAT_RANGE = 4.4;
const BAT_CONE_DOT = 0.1;
const BAT_LIFT = 0.5;
const MINE_ARM_TIME = 3.0;
const UPPERCUT_CARVE_RADIUS = 2.2;
const UPPERCUT_RANGE_HORIZ = 2.8;
const UPPERCUT_NEAR_DIST = 1.6;
const UPPERCUT_DY_MIN = -1.5;
const UPPERCUT_DY_MAX = 3.2;
const UPPERCUT_CONE_DOT = 0.05;
const UPPERCUT_SELF_LIFT = 13.0;
const UPPERCUT_SELF_FWD = 3.0;
const POKE_RANGE = 2.6;
const POKE_CONE_DOT = 0.15;
const POKE_NEAR_DIST = 1.2;
const AXE_RANGE = 2.7;
const AXE_CONE_DOT = 0.1;
const AXE_NEAR_DIST = 1.2;

export function swingBat(m: EngineCore, active: UnitState): void {
  const def = WEAPONS.bat;
  const aimDir = getAimDirection(active.aimYaw, active.aimPitch);
  const launchDir = normalize3({ x: aimDir.x, y: aimDir.y + BAT_LIFT, z: aimDir.z });

  for (const target of m.units) {
    if (!target.alive || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > BAT_RANGE) continue;

    if (dist > 1e-6) {
      const dot = (dx * aimDir.x + dy * aimDir.y + dz * aimDir.z) / dist;
      if (dot <= BAT_CONE_DOT) continue;
    }

    applyDirectDamage(m, target, def.maxDamage, active.teamIndex, 'bat');
    if (!target.frozen) {
      applyKnockback(target, scale3(launchDir, def.knockbackStrength));
    }
  }

  if (m.fortSystem) {
    const origin: Vec3 = { x: active.pos.x, y: active.pos.y + 0.35, z: active.pos.z };
    const voxelHit = raycastVoxels(m.grid, origin, aimDir, BAT_RANGE);
    if (voxelHit.hit) {
      const dmg = Math.round(def.maxDamage * m.damageMultiplier);
      const fortRes = m.fortSystem.onVoxelDamage(voxelHit.voxel, dmg, 'bat', m.grid);
      processFortDamageResult(m, fortRes, active.teamIndex);
    }
  }

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'bat',
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'BAT_SWING',
    pos: { ...active.pos },
    dir: { ...aimDir },
  });
  m.emitQuip(active, 'fire');
  m.enterResolving();
}

export function performUppercut(m: EngineCore, active: UnitState, team: TeamState): void {
  const def = WEAPONS.uppercut;
  if (Number.isFinite(team.ammo.uppercut)) {
    team.ammo.uppercut--;
  }
  const fwd: Vec3 = {
    x: Math.sin(active.aimYaw),
    y: 0,
    z: Math.cos(active.aimYaw),
  };

  const carvePos: Vec3 = {
    x: active.pos.x + fwd.x * 0.6,
    y: active.pos.y + 2.0,
    z: active.pos.z + fwd.z * 0.6,
  };
  m.grid.carveCrater(
    carvePos,
    UPPERCUT_CARVE_RADIUS,
    getProtectedKeepVoxelPredicate(m),
    true,
  );
  if (m.fortSystem) {
    const dmg = Math.round(def.maxDamage * m.damageMultiplier);
    const fortRes = m.fortSystem.onExplosion(
      carvePos,
      UPPERCUT_CARVE_RADIUS,
      dmg,
      'uppercut',
      m.grid,
    );
    processFortDamageResult(m, fortRes, active.teamIndex);
  }
  revealExplosionToTeams(m, carvePos, UPPERCUT_CARVE_RADIUS, active.teamIndex);

  active.vel.x += fwd.x * UPPERCUT_SELF_FWD;
  active.vel.y = UPPERCUT_SELF_LIFT;
  active.vel.z += fwd.z * UPPERCUT_SELF_FWD;
  active.grounded = false;
  active.settled = false;
  active.sleepTimer = 0;
  active.fallStartY = active.pos.y;

  const launchDir = normalize3({ x: fwd.x * 0.55, y: 0.85, z: fwd.z * 0.55 });
  let firstHitUnitId: string | undefined;

  for (const target of m.units) {
    if (!target.alive || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > UPPERCUT_RANGE_HORIZ) continue;
    if (dy < UPPERCUT_DY_MIN || dy > UPPERCUT_DY_MAX) continue;

    if (horizDist > UPPERCUT_NEAR_DIST) {
      const dot = (dx * fwd.x + dz * fwd.z) / horizDist;
      if (dot < UPPERCUT_CONE_DOT) continue;
    }

    if (firstHitUnitId === undefined) {
      firstHitUnitId = target.id;
    }
    applyDirectDamage(m, target, def.maxDamage, active.teamIndex, 'uppercut');
    if (!target.frozen) {
      applyKnockback(target, scale3(launchDir, def.knockbackStrength));
    }
  }

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'uppercut',
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'MELEE_STRIKE',
    kind: 'uppercut',
    unitId: active.id,
    pos: { ...active.pos },
    dir: { ...fwd },
    hitUnitId: firstHitUnitId,
  });
  m.emitQuip(active, 'fire');
  m.enterResolving();
}

export function findNearestFrontUnit(
  m: EngineCore,
  active: UnitState,
  fwd: Vec3,
  maxDist: number,
  minDot: number,
  nearDist: number,
): UnitState | null {
  let best: UnitState | null = null;
  let bestDist = maxDist;

  for (const target of m.units) {
    if (!target.alive || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > bestDist) continue;

    if (dist > nearDist) {
      const dot = (dx * fwd.x + dz * fwd.z) / dist;
      if (dot < minDot) continue;
    }

    best = target;
    bestDist = dist;
  }

  return best;
}

export function performPoke(m: EngineCore, active: UnitState): void {
  const def = WEAPONS.poke;
  const fwd: Vec3 = {
    x: Math.sin(active.aimYaw),
    y: 0,
    z: Math.cos(active.aimYaw),
  };
  const target = findNearestFrontUnit(m, active, fwd, POKE_RANGE, POKE_CONE_DOT, POKE_NEAR_DIST);

  if (target && !target.frozen) {
    const pushDir = normalize3({ x: fwd.x, y: 0.25, z: fwd.z });
    applyKnockback(target, scale3(pushDir, def.knockbackStrength));
  }

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'poke',
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'MELEE_STRIKE',
    kind: 'poke',
    unitId: active.id,
    pos: { ...active.pos },
    dir: { ...fwd },
    hitUnitId: target?.id,
  });
  m.emitQuip(active, 'fire');
  m.enterResolving();
}

export function performBattleAxe(m: EngineCore, active: UnitState, team: TeamState): void {
  const def = WEAPONS.battle_axe;
  if (Number.isFinite(team.ammo.battle_axe)) {
    team.ammo.battle_axe--;
  }

  const fwd: Vec3 = {
    x: Math.sin(active.aimYaw),
    y: 0,
    z: Math.cos(active.aimYaw),
  };
  const target = findNearestFrontUnit(m, active, fwd, AXE_RANGE, AXE_CONE_DOT, AXE_NEAR_DIST);

  if (target) {
    const dmg = Math.max(1, Math.floor(effectiveHp(target) / 2));
    applyDirectDamage(m, target, dmg, active.teamIndex, 'battle_axe');
    if (!target.frozen) {
      const kbDir = normalize3({ x: fwd.x, y: 0.3, z: fwd.z });
      applyKnockback(target, scale3(kbDir, def.knockbackStrength));
    }
  }

  if (m.fortSystem) {
    const origin: Vec3 = { x: active.pos.x, y: active.pos.y + 0.35, z: active.pos.z };
    const voxelHit = raycastVoxels(m.grid, origin, fwd, AXE_RANGE);
    if (voxelHit.hit) {
      const dmg = Math.round(def.maxDamage * m.damageMultiplier);
      const fortRes = m.fortSystem.onVoxelDamage(voxelHit.voxel, dmg, 'battle_axe', m.grid);
      processFortDamageResult(m, fortRes, active.teamIndex);
    }
  }

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'battle_axe',
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'MELEE_STRIKE',
    kind: 'battle_axe',
    unitId: active.id,
    pos: { ...active.pos },
    dir: { ...fwd },
    hitUnitId: target?.id,
  });
  m.emitQuip(active, 'fire');
  m.enterResolving();
}

export function dropDynamite(m: EngineCore, active: UnitState, team: TeamState): void {
  const def = WEAPONS.dynamite;
  if (Number.isFinite(team.ammo.dynamite)) {
    team.ammo.dynamite--;
  }

  const dropPos: Vec3 = {
    x: active.pos.x,
    y: Math.max(m.waterLevel + 0.5, active.pos.y - UNIT_COLLISION_RADIUS + DYNAMITE_RADIUS),
    z: active.pos.z,
  };

  addProjectile(m, {
    id: m.nextId('dyn'),
    weaponId: 'dynamite',
    ownerId: active.id,
    pos: dropPos,
    vel: { x: 0, y: 0, z: 0 },
    fuse: def.defaultFuse,
    age: 0,
    bounces: false,
    bounceRestitution: 0,
    windFactor: 0,
    blastRadius: def.blastRadius,
    maxDamage: def.maxDamage,
    knockbackStrength: def.knockbackStrength,
  });

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'dynamite',
    pos: { ...dropPos },
  });
  m.emitQuip(active, 'fire');
  m.enterRetreat(m.attackRetreatSeconds());
}

export function dropMine(m: EngineCore, active: UnitState, team: TeamState): void {
  if (Number.isFinite(team.ammo.mine)) {
    team.ammo.mine--;
  }

  const dropPos: Vec3 = {
    x: active.pos.x,
    y: Math.max(m.waterLevel + 0.5, active.pos.y - UNIT_COLLISION_RADIUS + MINE_RADIUS),
    z: active.pos.z,
  };

  m.mines.push({
    id: m.nextId('mine'),
    ownerId: active.id,
    pos: dropPos,
    vel: { x: 0, y: 0, z: 0 },
    armed: false,
    armTimer: MINE_ARM_TIME,
    triggered: false,
    fuseTimer: MINE_FUSE_TIME,
    grounded: false,
  });

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'mine',
    pos: { ...dropPos },
  });
  m.emitQuip(active, 'fire');
  m.enterRetreat(m.attackRetreatSeconds());
}
