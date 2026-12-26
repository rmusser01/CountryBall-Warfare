// How balls move: walking, jumps and backflips, where they face, and drowning.
import { clamp, wrapAngle } from '../../core/math';
import { stepUnitMovement } from '../../physics/PhysicsStepper';
import { drowns, swims, wears } from '../../physics/Shoes';
import { snapYawToPlane } from '../../voxel/StripPlane';
import { backflip, held, ignoresKeys, startLeap, startLongJump, steerLeap } from '../Leap';
import { AIM_PITCH_MAX, aimPitchMinFor, DEATH_ANIM_SECONDS, type PlayerInput, type UnitState } from '../Types';
import type { EngineCore } from './EngineCore';

const EARLY_JUMP_SECONDS = 0.15;
export const LOW_GRAVITY_SCALE = 0.48;

export function stepAllUnits(
  m: EngineCore,
  activeMoveDir: { x: number; z: number },
  activeJump: boolean,
  dt: number,
  skipActiveUnit = false,
  activeUp = 0,
): { activeDamaged: boolean } {
  let activeDamaged = false;

  for (const unit of m.units) {
    if (!unit.alive) continue;
    const isActive = unit.id === m.activeUnitId;
    if (skipActiveUnit && isActive) continue;
    const moveDir = isActive ? activeMoveDir : { x: 0, z: 0 };
    const jump = isActive ? activeJump : false;
    const gravityScale = m.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0;

    const res = stepUnitMovement(
      m.grid,
      unit,
      moveDir,
      jump,
      m.waterLevel,
      dt,
      gravityScale,
      isActive && m.activeTool === null,
      isActive ? activeUp : 0,
    );

    if (res.jumped) {
      m.events.push({ type: 'JUMP', pos: { ...unit.pos } });
    }

    if (res.drowned) {
      drownUnit(m, unit);
      if (isActive) activeDamaged = true;
      continue;
    }

    if (res.fallDamage > 0) {
      unit.hurtTimer = 1.0;
      unit.eyeState = 'hurt';
      if (res.fallDamage > m.stats.biggestSingleHit.damage) {
        m.stats.biggestSingleHit = { unitName: unit.name, damage: res.fallDamage };
      }
      m.events.push({
        type: 'UNIT_DAMAGED',
        unitId: unit.id,
        pos: { ...unit.pos },
        damage: res.fallDamage,
        killed: false,
        source: 'fall',
      });
      m.emitQuip(unit, 'hurt');
      if (isActive) activeDamaged = true;
    }
  }

  return { activeDamaged };
}

/** `stepAllUnits` with the player's keys, plus the active ball's hop and backflip. */
export function stepLeaping(
  m: EngineCore,
  active: UnitState | null | undefined,
  input: PlayerInput,
  dt: number,
): { activeDamaged: boolean } {
  const keys = input.turnOnly ? { x: 0, z: 0 } : { x: input.moveX, z: input.moveZ };
  // Hold still while charging a shot.
  let move = m.isCharging ? { x: 0, z: 0 } : keys;
  let jump = !m.isCharging && input.jump;
  let flip = !m.isCharging && Boolean(input.backflip);
  if (active?.alive && swims(active, m.waterLevel)) {
    m.leap = null;
    return stepAllUnits(m, move, false, dt, false, m.isCharging ? 0 : clamp(input.reel ?? 0, -1, 1));
  }
  if (!active?.alive) return stepAllUnits(m, move, jump, dt);

  if (active.moveState === 'knocked') m.leap = null;
  else if (m.leap?.long) {
    const long = m.leap.long;
    if (active.grounded) long.landed = true;
    // Timed from touchdown, so a step down on the way doesn't cut it short.
    if (long.landed) long.skid -= dt;
    if (long.skid <= 0) m.leap = null;
  } else if (active.grounded) {
    // On a ledge just climbed the leap stays until the swing key is let go: see `ignoresKeys`.
    if (!(m.leap?.spot && m.leap.ignoreHeld && held(keys))) m.leap = null;
  }
  // Nothing starts during a skid.
  if (m.leap?.long?.landed) jump = flip = false;
  let long = jump && Boolean(input.longJump);
  // A backflip press with no hop left to turn is an ordinary jump press.
  if (flip && (!m.leap || m.leap.flipped || m.leap.long)) {
    jump = true;
    flip = input.jump; // unless the hop it turns starts in this very step
  }
  if (jump && !active.grounded && active.moveState !== 'knocked') {
    // Online the button can stay down a tick longer than the long-jump flag does.
    m.earlyLong = long || (m.earlyJump > 0 && m.earlyLong);
    m.earlyJump = EARLY_JUMP_SECONDS;
  }
  if (active.grounded && !m.leap?.long) {
    if (m.earlyJump > 0 && !m.isCharging) {
      jump = true;
      long ||= m.earlyLong;
    }
    m.earlyJump = 0;
  }
  let longVy: number | null = null;
  if (jump && active.grounded && active.moveState !== 'knocked') {
    if (long && held(move)) {
      const start = startLongJump(active, move);
      m.leap = start.leap;
      longVy = start.vy;
    } else {
      m.leap = startLeap(active, move);
      if (long) flip = true; // Shift+Space standing still
    }
  }

  if (m.leap) {
    const { ignoreHeld } = m.leap;
    move = steerLeap(m.leap, active, move);
    // Charging zeroes the movement; that isn't the player letting go of the key.
    if (m.isCharging) m.leap.ignoreHeld = ignoreHeld;
  }
  const result = stepAllUnits(m, move, jump, dt);

  // Climbing shoes: a wall that takes most of a long jump's speed ends it, so the held key can climb.
  const flying = m.leap?.long;
  if (
    flying &&
    !flying.landed &&
    wears(active, 'climbing_shoes') &&
    Math.hypot(active.vel.x, active.vel.z) < 0.75 * flying.speed
  ) {
    m.leap = null;
  }

  // After the step, which has just given an ordinary jump's speed.
  if (longVy !== null && !active.grounded) active.vel.y = longVy;
  // The hop onto a ledge ends where it lands: against a wall, what is left of its push would fling the ball off.
  if (m.leap?.spot && active.grounded && active.moveState !== 'knocked') active.vel.x = active.vel.z = 0;
  // After the step, so a take-off and a flip in the same tick don't overwrite each other.
  if (flip && m.leap && !m.leap.long && !active.grounded && active.moveState !== 'knocked') {
    const gravityScale = m.lowGravityActive ? LOW_GRAVITY_SCALE : 1.0;
    if (backflip(m.leap, active, held(keys), gravityScale)) {
      m.events.push({ type: 'JUMP', pos: { ...active.pos }, flipUnitId: active.id });
    }
  }
  return result;
}

export function applyUnitLookAndHeading(
  m: EngineCore,
  unit: UnitState,
  input: PlayerInput,
  dt: number,
  allowMoveHeading: boolean,
): void {
  if (m.grid.strip) {
    // Side View: walking turns the unit straight round to ±x; yaw input and strafe are ignored.
    const walking = allowMoveHeading && Math.abs(input.moveX) > 0.01;
    unit.yaw = snapYawToPlane(walking ? Math.atan2(input.moveX, 0) : unit.yaw);
    unit.aimYaw = unit.yaw;
  } else {
    if (allowMoveHeading && !input.strafe && Math.hypot(input.moveX, input.moveZ) > 0.01) {
      const targetYaw = Math.atan2(input.moveX, input.moveZ);
      const blend = Math.min(1, 12 * dt);
      unit.yaw = wrapAngle(unit.yaw + wrapAngle(targetYaw - unit.yaw) * blend);
      unit.aimYaw = wrapAngle(unit.aimYaw + wrapAngle(targetYaw - unit.aimYaw) * blend);
    }

    if (input.aimDeltaYaw !== 0) {
      unit.aimYaw = wrapAngle(unit.aimYaw + input.aimDeltaYaw);
      unit.yaw = unit.aimYaw;
    }
  }

  const minPitch = aimPitchMinFor(m.grid.strip);
  if (input.aimDeltaPitch !== 0) {
    unit.aimPitch = clamp(unit.aimPitch + input.aimDeltaPitch, minPitch, AIM_PITCH_MAX);
  } else {
    unit.aimPitch = clamp(unit.aimPitch, minPitch, AIM_PITCH_MAX);
  }
}

/** Whether movement keys may turn the active ball's facing and aim. */
export function keysTurnAim(m: EngineCore, unit: UnitState): boolean {
  return !ignoresKeys(m.leap, unit) && (Boolean(m.grid.strip) || !m.ropeFlight);
}

export function drownUnit(m: EngineCore, unit: UnitState): void {
  unit.pendingDamage = 0;
  unit.hp = 0;
  unit.alive = false;
  unit.frozen = false;
  unit.shoes = undefined;
  unit.settled = true;
  unit.moveState = 'normal';
  unit.grounded = false;
  unit.vel = { x: 0, y: 0, z: 0 };
  unit.eyeState = 'dead';
  m.deathHoldTimer = DEATH_ANIM_SECONDS;
  m.stats.drownings++;

  m.events.push({
    type: 'UNIT_DROWNED',
    unitId: unit.id,
    pos: { ...unit.pos },
  });
  m.events.push({
    type: 'SPLASH',
    pos: { x: unit.pos.x, y: m.waterLevel, z: unit.pos.z },
  });
  m.emitQuip(unit, 'drown');
  if (unit.id === m.activeUnitId) {
    m.activeUnitDamagedThisTurn = true;
  }
}

/**
 * Raise the ocean, drowning units and sinking mines/crates below it. When `cap` is given the level is
 * clamped to it (never lowered); sudden death rises uncapped so long matches still end.
 */
export function raiseWaterLevel(m: EngineCore, delta: number, cap?: number): void {
  const raised = m.waterLevel + delta;
  m.waterLevel = cap === undefined ? raised : Math.max(m.waterLevel, Math.min(raised, cap));

  // Simultaneous drowning check across all alive units
  for (const unit of m.units) {
    if (!unit.alive) continue;
    if (drowns(unit, m.waterLevel)) {
      drownUnit(m, unit);
    }
  }

  // Remove submerged mines and crates
  for (let i = m.mines.length - 1; i >= 0; i--) {
    if (m.mines[i].pos.y < m.waterLevel) {
      m.events.push({ type: 'SPLASH', pos: { ...m.mines[i].pos } });
      m.mines.splice(i, 1);
    }
  }
  for (let i = m.crates.length - 1; i >= 0; i--) {
    if (m.crates[i].pos.y < m.waterLevel) {
      m.events.push({ type: 'SPLASH', pos: { ...m.crates[i].pos } });
      m.crates.splice(i, 1);
    }
  }
}
