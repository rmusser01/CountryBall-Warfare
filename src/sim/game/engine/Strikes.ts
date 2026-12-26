// What a ball calls down or places at a chosen spot: air strikes, super strikes, disasters, teleport and the steel bridge.
import { effectiveHp } from '../../physics/Damage';
import { snapYawToPlane } from '../../voxel/StripPlane';
import { stampBridgeVoxels, validateBridgePlacement } from '../BridgeBuilder';
import {
  UNIT_COLLISION_RADIUS,
  type BridgeShape,
  type DisasterKind,
  type TeamState,
  type UnitState,
  type Vec3,
} from '../Types';
import { WEAPONS } from '../Weapons';
import { applyDirectDamage } from './Blasts';
import type { EngineCore } from './EngineCore';
import { raiseWaterLevel } from './Movement';
import { addProjectile, DEFAULT_SAFETY_FUSE } from './Projectiles';

const AIRSTRIKE_BOMB_COUNT = 5;
const AIRSTRIKE_SPACING = 3.8;
const AIRSTRIKE_DROP_SPEED = -6;
const NUKE_RADIATION_DAMAGE = 5;
const NUKE_WATER_RISE = 3.5;
const MAX_WATER_LEVEL_RATIO = 0.6;

export function fireAirstrike(m: EngineCore, target: Vec3, sweepYaw: number): boolean {
  if (m.phase !== 'ACTING' || m.activeTool !== null || m.weaponsBlocked()) return false;
  if (m.selectedWeapon !== 'airstrike') return false;
  if (
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.y) ||
    !Number.isFinite(target.z) ||
    !Number.isFinite(sweepYaw) ||
    target.x < 0 ||
    target.x >= m.grid.sizeX ||
    target.z < 0 ||
    target.z >= m.grid.sizeZ
  ) {
    return false;
  }

  const active = m.getActiveUnit();
  const team = m.teams[m.activeTeamIndex];
  if (!active || !active.alive || !team || team.ammo.airstrike <= 0) {
    return false;
  }

  team.ammo.airstrike--;
  const def = WEAPONS.airstrike;
  if (m.grid.strip) sweepYaw = snapYawToPlane(sweepYaw);
  const sx = Math.sin(sweepYaw);
  const sz = Math.cos(sweepYaw);
  const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;

  for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
    const offset = (i - half) * AIRSTRIKE_SPACING;
    addProjectile(m, {
      id: m.nextId('air'),
      weaponId: 'airstrike',
      ownerId: active.id,
      pos: {
        x: target.x + sx * offset,
        y: m.grid.sizeY + 11,
        z: target.z + sz * offset,
      },
      vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
      fuse: DEFAULT_SAFETY_FUSE,
      age: 0,
      bounces: false,
      bounceRestitution: 0,
      windFactor: def.windFactor,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
    });
  }

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'airstrike',
    pos: { ...active.pos },
  });
  m.emitQuip(active, 'fire');
  m.enterResolving();
  return true;
}

export function fireNapalmStrike(m: EngineCore, target: Vec3, sweepYaw: number): boolean {
  if (m.phase !== 'ACTING' || m.activeTool !== null || m.weaponsBlocked()) return false;
  if (m.selectedWeapon !== 'napalm_strike') return false;
  if (
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.y) ||
    !Number.isFinite(target.z) ||
    !Number.isFinite(sweepYaw) ||
    target.x < 0 ||
    target.x >= m.grid.sizeX ||
    target.z < 0 ||
    target.z >= m.grid.sizeZ
  ) {
    return false;
  }

  const active = m.getActiveUnit();
  const team = m.teams[m.activeTeamIndex];
  if (!active || !active.alive || !team || team.ammo.napalm_strike <= 0) {
    return false;
  }

  if (Number.isFinite(team.ammo.napalm_strike)) {
    team.ammo.napalm_strike--;
  }
  const def = WEAPONS.napalm_strike;
  if (m.grid.strip) sweepYaw = snapYawToPlane(sweepYaw);
  const sx = Math.sin(sweepYaw);
  const sz = Math.cos(sweepYaw);
  const half = (AIRSTRIKE_BOMB_COUNT - 1) * 0.5;

  for (let i = 0; i < AIRSTRIKE_BOMB_COUNT; i++) {
    const offset = (i - half) * AIRSTRIKE_SPACING;
    addProjectile(m, {
      id: m.nextId('napalm'),
      weaponId: 'napalm_strike',
      ownerId: active.id,
      pos: {
        x: target.x + sx * offset,
        y: m.grid.sizeY - 2,
        z: target.z + sz * offset,
      },
      vel: { x: 0, y: AIRSTRIKE_DROP_SPEED, z: 0 },
      fuse: DEFAULT_SAFETY_FUSE,
      age: 0,
      bounces: false,
      bounceRestitution: 0,
      windFactor: def.windFactor,
      blastRadius: def.blastRadius,
      maxDamage: def.maxDamage,
      knockbackStrength: def.knockbackStrength,
      isNapalmCanister: true,
    });
  }

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'napalm_strike',
    pos: { ...active.pos },
  });
  m.emitQuip(active, 'fire');
  m.enterResolving();
  return true;
}

/** Tabletop-click super strike (Marble Obelisk, Orbital Laser, 500KG Bomb). Unexplored targets are allowed. */
export function fireSuperStrike(m: EngineCore, target: Vec3): boolean {
  if (m.phase !== 'ACTING' || m.activeTool !== null || m.weaponsBlocked()) return false;
  const weapon = m.selectedWeapon;
  if (weapon !== 'obelisk' && weapon !== 'orbital_laser' && weapon !== 'bomb_500kg') return false;
  if (
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.y) ||
    !Number.isFinite(target.z) ||
    target.x < 0 ||
    target.x >= m.grid.sizeX ||
    target.z < 0 ||
    target.z >= m.grid.sizeZ ||
    target.y < 0 ||
    target.y > m.grid.sizeY + 24
  ) {
    return false;
  }

  const active = m.getActiveUnit();
  const team = m.teams[m.activeTeamIndex];
  if (!active || !active.alive || !team || team.ammo[weapon] <= 0) {
    return false;
  }

  if (Number.isFinite(team.ammo[weapon])) {
    team.ammo[weapon]--;
  }
  launchDisaster(m, weapon, active, target);
  return true;
}

export function launchDisaster(m: EngineCore, kind: DisasterKind, active: UnitState, target: Vec3): void {
  target = m.onPlane(target);
  m.disasters.start(kind, active, target, m.grid, m.waterLevel, m.rng);
  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: kind,
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'DISASTER_WARNING',
    kind,
    pos: { ...target },
    ownerTeamIndex: active.teamIndex,
  });
  m.emitQuip(active, 'fire');
  m.enterResolving();
}

/** Fallout Surge: radiation + poison on unfrozen enemies (never lethal), then the ocean rises. */
export function fireFalloutSurge(m: EngineCore, active: UnitState, team: TeamState): void {
  if (Number.isFinite(team.ammo.nuke)) {
    team.ammo.nuke--;
  }
  for (const unit of m.units) {
    if (!unit.alive || unit.frozen || unit.teamIndex === active.teamIndex) continue;
    unit.poisoned = true;
    const radiation = Math.min(NUKE_RADIATION_DAMAGE, Math.max(0, effectiveHp(unit) - 1));
    applyDirectDamage(m, unit, radiation, active.teamIndex, 'poison');
  }
  raiseWaterLevel(m, NUKE_WATER_RISE, m.grid.sizeY * MAX_WATER_LEVEL_RATIO);

  m.stats.shotsFired++;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'nuke',
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'NUKE_DETONATED',
    waterLevel: m.waterLevel,
    teamIndex: active.teamIndex,
  });
  if (active.alive) {
    m.emitQuip(active, 'fire');
  }
  m.enterResolving();
}

export function validateTeleportTarget(
  m: EngineCore,
  hitPoint: Vec3,
  hitNormal: Vec3,
  viewerTeam: number | null,
): { valid: boolean; landingPos: Vec3 } {
  const gx = Math.floor(hitPoint.x);
  const gy = Math.round(hitPoint.y);
  const gz = Math.floor(m.grid.strip ? m.grid.planeZ : hitPoint.z);
  const landingPos: Vec3 = {
    x: gx + 0.5,
    y: gy + UNIT_COLLISION_RADIUS,
    z: m.grid.strip ? m.grid.planeZ : gz + 0.5,
  };

  if (hitNormal.y <= 0.5) return { valid: false, landingPos };
  if (gx < 2 || gx >= m.grid.sizeX - 2 || gz < 2 || gz >= m.grid.sizeZ - 2) {
    return { valid: false, landingPos };
  }
  if (gy < m.waterLevel + 0.5 || gy + 3 >= m.grid.sizeY) {
    return { valid: false, landingPos };
  }
  if (!m.grid.isSolid(gx, gy - 1, gz)) {
    return { valid: false, landingPos };
  }
  for (let dy = 0; dy < 3; dy++) {
    if (m.grid.isSolid(gx, gy + dy, gz)) {
      return { valid: false, landingPos };
    }
  }
  if (m.fog.enabled && !m.fog.isPointExplored(viewerTeam, landingPos)) {
    return { valid: false, landingPos };
  }

  return { valid: true, landingPos };
}

export function executeTeleport(m: EngineCore, hitPoint: Vec3, hitNormal: Vec3): boolean {
  if (m.phase !== 'ACTING' || m.selectedWeapon !== 'teleport' || m.activeTool !== null || m.weaponsBlocked()) {
    return false;
  }
  const active = m.getActiveUnit();
  const team = m.teams[m.activeTeamIndex];
  if (!active || !active.alive || !team || team.ammo.teleport <= 0) {
    return false;
  }
  const check = validateTeleportTarget(m, hitPoint, hitNormal, active.teamIndex);
  if (!check.valid) return false;

  if (Number.isFinite(team.ammo.teleport)) {
    team.ammo.teleport--;
  }

  const from = { ...active.pos };
  active.pos = { ...check.landingPos };
  active.vel = { x: 0, y: 0, z: 0 };
  active.grounded = true;
  active.settled = true;
  active.fallStartY = active.pos.y;

  m.unitCommitted = true;
  m.events.push({
    type: 'TELEPORT',
    unitId: active.id,
    from,
    to: { ...active.pos },
  });
  m.emitQuip(active, 'fire');
  m.enterTurnEnd();
  return true;
}

export function placeSteelBridge(m: EngineCore, hitPoint: Vec3, yaw: number, shape: BridgeShape): boolean {
  if (
    m.phase !== 'ACTING' ||
    m.selectedWeapon !== 'girder' ||
    m.activeTool !== null ||
    m.weaponsBlocked() ||
    m.bridgeUsedThisTurn
  ) {
    return false;
  }
  if (
    !Number.isFinite(hitPoint.x) ||
    !Number.isFinite(hitPoint.y) ||
    !Number.isFinite(hitPoint.z) ||
    !Number.isFinite(yaw)
  ) {
    return false;
  }
  const active = m.getActiveUnit();
  const team = m.teams[m.activeTeamIndex];
  if (!active || !active.alive || !team || team.ammo.girder <= 0) {
    return false;
  }
  if (m.grid.strip) {
    // Bridge yaw 0 lays the span along +x (BridgeBuilder's frame), so Side View keeps 0 or π.
    hitPoint = m.onPlane(hitPoint);
    yaw = Math.cos(yaw) >= 0 ? 0 : Math.PI;
  }

  const check = validateBridgePlacement(
    hitPoint,
    yaw,
    shape,
    m.grid,
    m.waterLevel,
    m.units,
    m.fog,
    active.teamIndex,
  );
  if (!check.valid) return false;

  if (Number.isFinite(team.ammo.girder)) {
    team.ammo.girder--;
  }
  const voxelCount = stampBridgeVoxels(m.grid, check.voxels);
  m.bridgeUsedThisTurn = true;
  m.unitCommitted = true;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'girder',
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'BRIDGE_PLACED',
    pos: { ...hitPoint },
    yaw,
    shape,
    voxelCount,
  });
  m.emitQuip(active, 'fire');
  m.selectPostFreeActionWeapon(team);
  return true;
}
