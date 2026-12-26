// The tools that move a ball (Glide Chute, Jetpack, Pogo Stick, rope) and steering a critter.
import { distance3, getAimDirection, normalize3, scale3 } from '../../core/math';
import { effectiveHp } from '../../physics/Damage';
import { applyKnockback, MOVE_SPEED } from '../../physics/PhysicsStepper';
import { attachRope, findRopeHold, ledgeAbove, stepRope } from '../../physics/RopePhysics';
import { climbLeap, held } from '../Leap';
import { bounceSpeed, landsOn, nextBounce, POGO_STEER_RATE, STOMP_LIFT, stompDamage } from '../Pogo';
import type { ActiveToolState, PlayerInput, TeamState, UnitState } from '../Types';
import { ROPE_REST_SECONDS, WEAPONS } from '../Weapons';
import { applyDirectDamage } from './Blasts';
import type { EngineCore } from './EngineCore';
import { MINE_FUSE_TIME, checkCratePickups, stepCrates, stepMines } from './Items';
import { LOW_GRAVITY_SCALE, applyUnitLookAndHeading, drownUnit, keysTurnAim, stepAllUnits } from './Movement';

export const JETPACK_MAX_FUEL = 4.5;
const JETPACK_THRUST_ACCEL = 48; // offsets GRAVITY=32 for crisp +16 upward climb
const JETPACK_MAX_UP_SPEED = 11.5;
const JETPACK_STEER_SPEED = 11.5;
const PARACHUTE_MAX_FALL_SPEED = 2.5;
const PARACHUTE_STEER_SPEED = 5.5;
const PARACHUTE_WIND_FACTOR = 0.45;

export function stepParachute(m: EngineCore, active: UnitState, input: PlayerInput, dt: number): void {
  applyUnitLookAndHeading(m, active, input, dt, false);

  const moveMag = Math.hypot(input.moveX, input.moveZ);
  const moveDirX = moveMag > 0.01 ? input.moveX / moveMag : 0;
  const moveDirZ = moveMag > 0.01 ? input.moveZ / moveMag : 0;
  const targetVx = moveDirX * PARACHUTE_STEER_SPEED + m.wind.x * PARACHUTE_WIND_FACTOR;
  const targetVz = moveDirZ * PARACHUTE_STEER_SPEED + m.wind.z * PARACHUTE_WIND_FACTOR;
  const blend = Math.min(1, 8 * dt);
  active.vel.x += (targetVx - active.vel.x) * blend;
  active.vel.z += (targetVz - active.vel.z) * blend;
  active.settled = false;
  active.sleepTimer = 0;

  if (active.vel.y < -PARACHUTE_MAX_FALL_SPEED) {
    active.vel.y = -PARACHUTE_MAX_FALL_SPEED;
  }
  active.fallStartY = active.pos.y;

  const activeHpBefore = effectiveHp(active);
  const unitStep = stepAllUnits(m, { x: 0, z: 0 }, false, dt);

  if (active.alive) {
    if (active.vel.y < -PARACHUTE_MAX_FALL_SPEED) {
      active.vel.y = -PARACHUTE_MAX_FALL_SPEED;
    }
    active.fallStartY = active.pos.y;
  }

  stepCrates(m, dt);
  checkCratePickups(m);
  const mineTriggered = stepMines(m, dt, true);

  const activeDamaged = unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
  if (activeDamaged) {
    m.activeTool = null;
    m.parachuteUsedThisTurn = true;
    m.activeUnitDamagedThisTurn = true;
    m.enterResolving();
    return;
  }

  if (mineTriggered) {
    m.activeTool = null;
    m.parachuteUsedThisTurn = true;
    m.enterRetreat(MINE_FUSE_TIME);
    return;
  }

  if (active.grounded) {
    m.activeTool = null;
    m.parachuteUsedThisTurn = true;
    active.fallStartY = active.pos.y;
    if (input.fireHeld) {
      m.chargeSuppressed = true;
    }
    const team = m.teams[m.activeTeamIndex];
    if (team) {
      m.selectPostFreeActionWeapon(team);
    }
    return;
  }

  if (m.turnTimer <= 0) {
    m.activeTool = null;
    m.parachuteUsedThisTurn = true;
    m.endTurnIdle(active);
  }
}

export function deployParachute(m: EngineCore, active: UnitState, team: TeamState): void {
  if (Number.isFinite(team.ammo.parachute)) {
    team.ammo.parachute--;
  }
  m.parachuteArmed = false;
  m.activeTool = { kind: 'parachute' };
  active.vel.y = Math.max(active.vel.y, -PARACHUTE_MAX_FALL_SPEED);
  active.fallStartY = active.pos.y;
  m.unitCommitted = true;
  m.events.push({
    type: 'WEAPON_FIRED',
    unitId: active.id,
    weaponId: 'parachute',
    pos: { ...active.pos },
  });
  m.events.push({
    type: 'CHUTE_DEPLOYED',
    unitId: active.id,
    pos: { ...active.pos },
  });
}

export function stepJetpack(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'jetpack' }>,
  input: PlayerInput,
  dt: number,
): void {
  applyUnitLookAndHeading(m, active, input, dt, keysTurnAim(m, active));

  const thrusting = (input.fireHeld || input.jump) && tool.fuel > 0;
  tool.thrusting = thrusting;

  if (thrusting) {
    tool.fuel = Math.max(0, tool.fuel - dt);
    active.vel.y = Math.min(JETPACK_MAX_UP_SPEED, active.vel.y + JETPACK_THRUST_ACCEL * dt);
    active.grounded = false;
    active.settled = false;
    active.sleepTimer = 0;
  }

  // Horizontal flight steering
  const moveMag = Math.hypot(input.moveX, input.moveZ);
  if (moveMag > 0.01) {
    const targetVx = (input.moveX / moveMag) * JETPACK_STEER_SPEED;
    const targetVz = (input.moveZ / moveMag) * JETPACK_STEER_SPEED;
    const blend = Math.min(1, 10 * dt);
    active.vel.x += (targetVx - active.vel.x) * blend;
    active.vel.z += (targetVz - active.vel.z) * blend;
    active.settled = false;
    active.sleepTimer = 0;
  } else if (!active.grounded) {
    const airDamp = Math.exp(-2.5 * dt);
    active.vel.x *= airDamp;
    active.vel.z *= airDamp;
  }

  // Soft-landing protection whenever descending gently or climbing
  if (active.vel.y >= -4) {
    active.fallStartY = active.pos.y;
  }

  const activeHpBefore = effectiveHp(active);
  const unitStep = stepAllUnits(m, { x: 0, z: 0 }, false, dt);

  if (active.alive && active.vel.y >= -4) {
    active.fallStartY = active.pos.y;
  }

  stepCrates(m, dt);
  checkCratePickups(m);
  const mineTriggered = stepMines(m, dt, true);

  m.events.push({
    type: 'TOOL_TICK',
    tool: 'jetpack',
    unitId: active.id,
    pos: { ...active.pos },
    dir: getAimDirection(active.aimYaw, active.aimPitch),
    active: tool.thrusting,
  });

  const activeDamaged = unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
  if (activeDamaged) {
    m.activeUnitDamagedThisTurn = true;
    m.activeTool = null;
    m.enterResolving();
    return;
  }

  if (mineTriggered) {
    m.activeTool = null;
    m.enterRetreat(MINE_FUSE_TIME);
    return;
  }

  if (tool.fuel <= 0) {
    m.detachJetpack();
    if (input.fireHeld) {
      m.chargeSuppressed = true;
    }
    return;
  }

  if (m.turnTimer <= 0) {
    m.activeTool = null;
    m.endTurnIdle(active);
  }
}

export function stepPogo(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'pogo' }>,
  input: PlayerInput,
  dt: number,
): void {
  applyUnitLookAndHeading(m, active, input, dt, keysTurnAim(m, active));

  const mag = Math.max(1e-6, Math.hypot(input.moveX, input.moveZ));
  const speed = mag > 0.01 ? MOVE_SPEED : 0;
  const blend = Math.min(1, POGO_STEER_RATE * dt);
  active.vel.x += ((input.moveX / mag) * speed - active.vel.x) * blend;
  active.vel.z += ((input.moveZ / mag) * speed - active.vel.z) * blend;

  // The spring takes every landing, so a fall only counts once the ball is off the stick.
  active.fallStartY = active.pos.y;
  const hpBefore = effectiveHp(active);
  const unitStep = stepAllUnits(m, { x: 0, z: 0 }, false, dt);
  active.fallStartY = active.pos.y;
  tool.topY = Math.max(tool.topY, active.pos.y);

  stepCrates(m, dt);
  checkCratePickups(m);
  const mineTriggered = stepMines(m, dt, true);

  if (unitStep.activeDamaged || effectiveHp(active) < hpBefore || !active.alive) {
    m.activeUnitDamagedThisTurn = true;
    m.activeTool = null;
    m.enterResolving();
    return;
  }

  const under = active.vel.y < 0 ? ballUnder(m, active) : null;
  const stomped = under !== null && under.teamIndex !== active.teamIndex;
  if (stomped) stomp(m, active, under, tool);
  else if (active.grounded || under) bouncePogo(m, active, tool, nextBounce(tool.bounce, input.jump));

  if (mineTriggered) {
    m.activeTool = null;
    m.enterRetreat(m.mineRetreatSeconds(stomped));
  } else if (stomped) {
    m.activeTool = null;
    m.enterResolving();
  } else if (m.turnTimer <= 0) {
    m.activeTool = null;
    m.endTurnIdle(active);
  }
}

export function bouncePogo(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'pogo' }>,
  bounce: number,
): void {
  tool.bounce = bounce;
  tool.topY = active.pos.y;
  active.vel.y = bounceSpeed(bounce);
  active.grounded = false;
  active.settled = false;
  active.sleepTimer = 0;
  active.fallStartY = active.pos.y;
  m.events.push({ type: 'JUMP', pos: { ...active.pos }, pogo: bounce });
}

export function stomp(m: EngineCore, active: UnitState, foe: UnitState, tool: Extract<ActiveToolState, { kind: 'pogo' }>): void {
  const def = WEAPONS.pogo;
  applyDirectDamage(m, foe, stompDamage(tool.topY - foe.pos.y, def.maxDamage), active.teamIndex, 'pogo');
  // Away from the rider, or the way the rider faces when it came down dead centre.
  let away = { x: foe.pos.x - active.pos.x, z: foe.pos.z - active.pos.z };
  if (Math.hypot(away.x, away.z) < 0.05) away = { x: Math.sin(active.yaw), z: Math.cos(active.yaw) };
  const flat = Math.hypot(away.x, away.z);
  const dir = normalize3({ x: away.x / flat, y: STOMP_LIFT, z: away.z / flat });
  if (!foe.frozen) applyKnockback(foe, scale3(dir, def.knockbackStrength));

  bouncePogo(m, active, tool, 0);
  m.stats.shotsFired++;
  m.events.push({
    type: 'MELEE_STRIKE',
    kind: 'stomp',
    unitId: active.id,
    pos: { ...foe.pos },
    dir,
    hitUnitId: foe.id,
  });
  m.emitQuip(active, 'fire');
}

/** The nearest ball the falling active one has come down on, if any. */
export function ballUnder(m: EngineCore, active: UnitState): UnitState | null {
  let best: UnitState | null = null;
  for (const u of m.units) {
    if (!u.alive || u === active || !landsOn(active.pos, u.pos)) continue;
    if (!best || distance3(active.pos, u.pos) < distance3(active.pos, best.pos)) best = u;
  }
  return best;
}

export function fireRope(m: EngineCore, active: UnitState): void {
  if (m.ropeLatchesLeft <= 0) return;
  // The only event: anything at the anchor would give away a hidden ball's rope.
  m.events.push({ type: 'WEAPON_FIRED', unitId: active.id, weaponId: 'rope', pos: { ...active.pos } });
  const hold = findRopeHold(m.grid, active);
  if (!hold) return;
  m.ropeLatchesLeft--;
  m.activeTool = {
    kind: 'rope',
    swung: false,
    standing: active.grounded,
    restTime: 0,
    ...attachRope(hold, active),
  };
}

export function stepRopeTool(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'rope' }>,
  input: PlayerInput,
  dt: number,
): void {
  // Walking with the rope attached turns the ball as ever; swinging in 3D doesn't.
  applyUnitLookAndHeading(m, active, input, dt, Boolean(m.grid.strip) || tool.standing);

  const activeHpBefore = effectiveHp(active);
  stepAllUnits(m, { x: 0, z: 0 }, false, dt, true);
  const keys = { x: input.moveX, z: input.moveZ };
  const gravityScale = m.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0;
  const { drowned, standing } = stepRope(
    m.grid,
    active,
    tool,
    keys,
    input.reel ?? 0,
    m.waterLevel,
    dt,
    gravityScale,
  );
  if (drowned) drownUnit(m, active);

  stepCrates(m, dt);
  checkCratePickups(m);
  const mineTriggered = stepMines(m, dt, true);

  if (!active.alive || effectiveHp(active) < activeHpBefore) {
    m.activeUnitDamagedThisTurn = true;
    endRope(m, active);
    m.enterResolving();
    return;
  }

  if (mineTriggered) {
    endRope(m, active);
    m.enterRetreat(m.mineRetreatSeconds(false));
    return;
  }

  tool.standing = standing;
  if (!standing) tool.swung = true;
  const reel = input.reel ?? 0;
  const ledge = reel > 0 ? ledgeAbove(m.grid, tool, active.pos) : null;
  if (ledge) {
    endRope(m, active);
    active.grounded = false;
    m.leap = climbLeap(active, ledge, gravityScale);
    m.events.push({ type: 'JUMP', pos: { ...active.pos } });
  }
  const still = standing && !held(keys) && reel === 0 && Math.hypot(active.vel.x, active.vel.y, active.vel.z) < 0.5;
  tool.restTime = tool.swung && still ? tool.restTime + dt : 0;
  if (tool.restTime >= ROPE_REST_SECONDS) endRope(m, active);

  if (m.turnTimer <= 0) {
    endRope(m, active);
    m.endTurnIdle(active);
  }
}

/** The one way off the rope. Call it before entering another phase, which drops the tool without it. */
export function endRope(m: EngineCore, active: UnitState): void {
  const tool = m.activeTool;
  if (tool?.kind !== 'rope') return;
  // A ball skimming the ground would otherwise be treated as walking and lose its speed.
  if (!tool.standing) active.grounded = false;
  m.activeTool = null;
  m.leap = null;
  m.ropeFlight = true;
  m.jumpSuppressed = true;
  m.chargeSuppressed = true;
}

export function stepCritterControl(
  m: EngineCore,
  active: UnitState,
  tool: Extract<ActiveToolState, { kind: 'critter_control' }>,
  input: PlayerInput,
  dt: number,
): void {
  const activeHpBefore = effectiveHp(active);
  const unitStep = stepAllUnits(m, { x: 0, z: 0 }, false, dt);
  stepCrates(m, dt);
  checkCratePickups(m);
  stepMines(m, dt, true);
  m.stepHazards(dt);

  const activeDamagedBeforeControl =
    unitStep.activeDamaged || effectiveHp(active) < activeHpBefore || !active.alive;
  if (activeDamagedBeforeControl) {
    m.activeTool = null;
    m.activeUnitDamagedThisTurn = true;
    m.enterResolving();
    return;
  }

  const firePressed = input.fireHeld && !m.prevFireHeld;
  m.critters.applyControlInput(
    tool.critterId,
    m.grid.strip ? 0 : input.aimDeltaYaw,
    input.aimDeltaPitch,
    firePressed,
    m.critterCallbacks,
  );
  m.stepCritters(dt);

  const activeDamagedAfterControl = effectiveHp(active) < activeHpBefore || !active.alive;
  if (activeDamagedAfterControl) {
    m.activeUnitDamagedThisTurn = true;
  }

  if (m.critters.getCritterById(tool.critterId) === null || activeDamagedAfterControl) {
    m.activeTool = null;
    m.enterResolving();
  }
}
