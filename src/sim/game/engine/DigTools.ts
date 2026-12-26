// The digging tools: the blowtorch and the drill, one tick at a time while they are out.
import { clamp, getAimDirection, normalize3, scale3, wrapAngle } from '../../core/math';
import { effectiveHp } from '../../physics/Damage';
import { applyKnockback } from '../../physics/PhysicsStepper';
import { drowns } from '../../physics/Shoes';
import { snapYawToPlane } from '../../voxel/StripPlane';
import {
  BLOWTORCH_PITCH_MAX,
  BLOWTORCH_PITCH_MIN,
  UNIT_COLLISION_RADIUS,
  type ActiveToolState,
  type PlayerInput,
  type UnitState,
  type Vec3,
} from '../Types';
import { WEAPONS } from '../Weapons';
import { applyDirectDamage, processFortDamageResult } from './Blasts';
import type { EngineCore } from './EngineCore';
import { checkCratePickups, stepCrates, stepMines } from './Items';
import { drownUnit, stepAllUnits } from './Movement';

export const BLOWTORCH_DURATION = 2.6;
const BLOWTORCH_SPEED = 6.5;
const BLOWTORCH_RADIUS = 2.0;
export const BLOWTORCH_CARVE_STEP = 0.75;
const BLOWTORCH_BURN_RANGE = 3.0;
const BLOWTORCH_BURN_COOLDOWN = 0.55;
const BLOWTORCH_NOZZLE_OFFSET = 1.15;
const BLOWTORCH_TURN_RATE = 1.8;
export const DRILL_DURATION = 2.6;
const DRILL_SPEED = 5.5;
const DRILL_RADIUS = 2.2;
export const DRILL_CARVE_STEP = 0.75;
const FORT_DIG_TOOL_VOXEL_DAMAGE = 6;

export function stepBlowtorch(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'blowtorch' }>,
  input: PlayerInput,
  dt: number,
): void {
  // Early stop on second edge-triggered fire press
  if (input.fireHeld && !m.prevFireHeld) {
    m.activeTool = null;
    m.enterRetreat(m.attackRetreatSeconds());
    return;
  }

  // Steer yaw via aimDeltaYaw + lateral input projected onto aimYaw's right vector (-cos(yaw), sin(yaw)); clamp pitch to the torch's own limits
  const rightDot =
    -Math.cos(active.aimYaw) * input.moveX + Math.sin(active.aimYaw) * input.moveZ;
  const steerYaw = input.aimDeltaYaw - rightDot * BLOWTORCH_TURN_RATE * dt;
  if (m.grid.strip) {
    // Side View: A/D turns the torch round to tunnel that way.
    if (input.moveX !== 0) {
      active.yaw = active.aimYaw = snapYawToPlane(input.moveX * (Math.PI / 2));
    }
  } else if (steerYaw !== 0) {
    active.aimYaw = wrapAngle(active.aimYaw + steerYaw);
    active.yaw = active.aimYaw;
  }
  active.aimPitch = clamp(
    active.aimPitch + input.aimDeltaPitch,
    BLOWTORCH_PITCH_MIN,
    BLOWTORCH_PITCH_MAX,
  );

  const dir = getAimDirection(active.aimYaw, active.aimPitch);
  const stepDist = BLOWTORCH_SPEED * dt;

  // While cutting, drive along the carved centerline (overriding gravity so uphill tunnels climb smoothly)
  if (m.torchCutting) {
    active.pos.x = clamp(active.pos.x + dir.x * stepDist, 2, m.grid.sizeX - 3);
    active.pos.y = clamp(
      active.pos.y + dir.y * stepDist,
      1 + UNIT_COLLISION_RADIUS,
      m.grid.sizeY - 2,
    );
    active.pos.z = clamp(active.pos.z + dir.z * stepDist, 2, m.grid.sizeZ - 3);
    active.vel = { x: 0, y: 0, z: 0 };
    active.fallStartY = active.pos.y;
    active.grounded = true;
    active.settled = false;
    active.sleepTimer = 0;
  }

  const activeHpBefore = effectiveHp(active);

  // Carve R=2.0 every 0.75 voxels ahead of the nozzle
  tool.distSinceCarve += stepDist;
  while (tool.distSinceCarve >= BLOWTORCH_CARVE_STEP) {
    tool.distSinceCarve -= BLOWTORCH_CARVE_STEP;
    const nozzleCenter: Vec3 = {
      x: active.pos.x + dir.x * BLOWTORCH_NOZZLE_OFFSET,
      y: active.pos.y + dir.y * BLOWTORCH_NOZZLE_OFFSET,
      z: active.pos.z + dir.z * BLOWTORCH_NOZZLE_OFFSET,
    };
    const { carvedCount } = m.grid.carveCrater(nozzleCenter, BLOWTORCH_RADIUS, undefined, true);

    if (m.fortSystem && carvedCount > 0) {
      const dmg = Math.max(1, Math.round(FORT_DIG_TOOL_VOXEL_DAMAGE * m.damageMultiplier));
      const fortRes = m.fortSystem.onVoxelDamage(nozzleCenter, dmg, 'blowtorch', m.grid);
      processFortDamageResult(m, fortRes, active.teamIndex);
      if (!active.alive || effectiveHp(active) < activeHpBefore) {
        m.activeUnitDamagedThisTurn = true;
        m.activeTool = null;
        m.enterResolving();
        return;
      }
    }

    // Nothing to bite: stop driving and let the ball walk and fall with the flame still lit
    if (carvedCount === 0 && m.torchCutting) {
      active.vel = { x: dir.x * BLOWTORCH_SPEED, y: 0, z: dir.z * BLOWTORCH_SPEED };
      active.fallStartY = active.pos.y;
    }
    // A falling ball cannot catch itself on the flame: it takes hold again only once landed
    m.torchCutting = carvedCount > 0 && (m.torchCutting || active.grounded);
  }

  // Offensive roast on nearby units with per-unit cooldown
  for (const id of Object.keys(tool.burnCooldowns)) {
    tool.burnCooldowns[id] = Math.max(0, tool.burnCooldowns[id] - dt);
  }
  for (const target of m.units) {
    if (!target.alive || target.id === active.id) continue;
    const dx = target.pos.x - active.pos.x;
    const dy = target.pos.y - active.pos.y;
    const dz = target.pos.z - active.pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > BLOWTORCH_BURN_RANGE) continue;

    if (dist > 1e-6) {
      const dot = (dx * dir.x + dy * dir.y + dz * dir.z) / dist;
      if (dot <= 0.35) continue;
    }
    if ((tool.burnCooldowns[target.id] ?? 0) > 0) continue;

    applyDirectDamage(m, target, WEAPONS.blowtorch.maxDamage, active.teamIndex, 'blowtorch');
    if (!target.frozen) {
      const pushDir = normalize3({ x: dir.x, y: dir.y + 0.35, z: dir.z });
      applyKnockback(target, scale3(pushDir, WEAPONS.blowtorch.knockbackStrength));
    }
    tool.burnCooldowns[target.id] = BLOWTORCH_BURN_COOLDOWN;
  }

  m.events.push({
    type: 'TOOL_TICK',
    tool: 'blowtorch',
    unitId: active.id,
    pos: { ...active.pos },
    dir: { ...dir },
    active: true,
  });

  if (m.torchCutting) {
    stepAllUnits(m, { x: 0, z: 0 }, false, dt, true);
  } else {
    stepAllUnits(m, { x: dir.x, z: dir.z }, false, dt);
  }
  stepCrates(m, dt);
  checkCratePickups(m);
  const mineTriggered = stepMines(m, dt, true);

  if (active.alive && drowns(active, m.waterLevel)) {
    m.activeTool = null;
    drownUnit(m, active);
    m.enterResolving();
    return;
  }

  if (effectiveHp(active) < activeHpBefore || !active.alive) {
    m.activeUnitDamagedThisTurn = true;
    m.activeTool = null;
    m.enterResolving();
    return;
  }

  if (mineTriggered) {
    m.activeTool = null;
    m.enterRetreat(m.mineRetreatSeconds(true));
    return;
  }

  tool.timeLeft = Math.max(0, tool.timeLeft - dt);
  if (tool.timeLeft <= 0) {
    m.activeTool = null;
    m.enterRetreat(m.attackRetreatSeconds());
    return;
  }

  if (m.turnTimer <= 0) {
    m.activeTool = null;
    // A ball burning out in the open may be falling: the next turn waits for the landing.
    if (m.config.retreatSeconds || !active.grounded) m.enterResolving();
    else m.enterTurnEnd();
  }
}

export function stepDrill(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'drill' }>,
  input: PlayerInput,
  dt: number,
): void {
  // Early stop on second edge-triggered fire press
  if (input.fireHeld && !m.prevFireHeld) {
    m.activeTool = null;
    m.enterRetreat(m.attackRetreatSeconds());
    return;
  }

  const stepDist = DRILL_SPEED * dt;
  active.pos.y -= stepDist;
  active.vel = { x: 0, y: 0, z: 0 };
  active.fallStartY = active.pos.y;
  active.grounded = true;
  active.settled = false;
  active.sleepTimer = 0;

  // Safety auto-stop at bedrock or water buffer
  const minSafeY = Math.max(1 + UNIT_COLLISION_RADIUS, m.waterLevel + 1.5);
  if (active.pos.y <= minSafeY) {
    active.pos.y = minSafeY;
    active.fallStartY = active.pos.y;
    m.activeTool = null;
    m.enterRetreat(m.attackRetreatSeconds());
    return;
  }

  const activeHpBefore = effectiveHp(active);

  tool.distSinceCarve += stepDist;
  while (tool.distSinceCarve >= DRILL_CARVE_STEP) {
    tool.distSinceCarve -= DRILL_CARVE_STEP;
    const keepFloorY = Math.ceil(m.waterLevel - 2.1);
    const minCarveCenterY = keepFloorY + 0.5 + DRILL_RADIUS + 0.05;
    const carveCenter: Vec3 = {
      x: active.pos.x,
      y: Math.max(active.pos.y - 0.6, minCarveCenterY),
      z: active.pos.z,
    };
    const { carvedCount } = m.grid.carveCrater(carveCenter, DRILL_RADIUS, undefined, true);

    if (m.fortSystem && carvedCount > 0) {
      const dmg = Math.max(1, Math.round(FORT_DIG_TOOL_VOXEL_DAMAGE * m.damageMultiplier));
      const fortRes = m.fortSystem.onVoxelDamage(carveCenter, dmg, 'drill', m.grid);
      processFortDamageResult(m, fortRes, active.teamIndex);
      if (!active.alive || effectiveHp(active) < activeHpBefore) {
        m.activeUnitDamagedThisTurn = true;
        m.activeTool = null;
        m.enterResolving();
        return;
      }
    }

    // Open-air arch breakout check
    if (carvedCount === 0) {
      const footY = active.pos.y - UNIT_COLLISION_RADIUS;
      const solidBelow1 = m.grid.isSolid(active.pos.x, footY - 0.6, active.pos.z);
      const solidBelow2 = m.grid.isSolid(active.pos.x, footY - 1.5, active.pos.z);
      if (!solidBelow1 && !solidBelow2) {
        m.activeTool = null;
        active.grounded = false;
        active.settled = false;
        active.fallStartY = active.pos.y;
        m.enterResolving();
        return;
      }
    }
  }

  m.events.push({
    type: 'TOOL_TICK',
    tool: 'drill',
    unitId: active.id,
    pos: { ...active.pos },
    dir: { x: 0, y: -1, z: 0 },
    active: true,
  });

  stepAllUnits(m, { x: 0, z: 0 }, false, dt, true);
  stepCrates(m, dt);
  checkCratePickups(m);
  const mineTriggered = stepMines(m, dt, true);

  if (effectiveHp(active) < activeHpBefore || !active.alive) {
    m.activeUnitDamagedThisTurn = true;
    m.activeTool = null;
    m.enterResolving();
    return;
  }

  if (mineTriggered) {
    m.activeTool = null;
    m.enterRetreat(m.mineRetreatSeconds(true));
    return;
  }

  tool.timeLeft = Math.max(0, tool.timeLeft - dt);
  if (tool.timeLeft <= 0) {
    m.activeTool = null;
    m.enterRetreat(m.attackRetreatSeconds());
    return;
  }

  if (m.turnTimer <= 0) {
    m.activeTool = null;
    if (m.config.retreatSeconds) m.enterResolving();
    else m.enterTurnEnd();
  }
}
