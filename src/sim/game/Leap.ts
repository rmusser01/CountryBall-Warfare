import { GRAVITY, JUMP_SPEED } from '../physics/PhysicsStepper';
import type { UnitState, Vec3 } from './Types';

/** Blocks a standing jump carries the ball forward on flat ground. */
export const HOP_DISTANCE = 4;
/** Peak of a backflip, blocks above the take-off point. */
export const BACKFLIP_HEIGHT = 5;
/** Blocks behind the take-off point a backflip comes down. */
export const BACKFLIP_BACK = 3;
/** Blocks a long jump carries the ball through the air on flat ground. */
export const LONG_JUMP_AIR = 12;
/** Peak of a long jump, blocks above the take-off point. */
export const LONG_JUMP_HEIGHT = 2;
/** After a long jump the ball skids this long, with no walking or jumping: chaining them can't replace walking. */
export const LONG_SKID_SECONDS = 0.5;
/** Speed the skid starts at; it dies away over `LONG_SKID_SECONDS`. */
const LONG_SKID_SPEED = 5;

/** The active ball's jump in flight: a hop, a walking jump, or either turned into a backflip. */
export interface Leap {
  takeoff: Vec3;
  /** Facing at take-off, horizontal. */
  face: { x: number; z: number };
  /** Horizontal velocity written to the ball every tick, so a wall only stalls it until it is over the edge. */
  push: { x: number; z: number } | null;
  flipped: boolean;
  /** A movement key was held when the flip started and hasn't been let go since. */
  ignoreHeld: boolean;
  /** A long jump, flying at `speed` along `face`; `skid` is the time left once it has come down. */
  long?: { speed: number; landed: boolean; skid: number };
}

export const held = (move: { x: number; z: number }) => Math.hypot(move.x, move.z) > 0.01;

/** Movement keys neither steer nor turn a flipped ball while it rises, or while one held since before is still down. */
export function ignoresKeys(leap: Leap | null, unit: UnitState): boolean {
  // A leap outlives its landing or knock until the next step clears it; it holds nothing back by then.
  if (!leap || unit.moveState === 'knocked') return false;
  if (leap.long) return true; // committed until the skid is over
  if (!leap.flipped || unit.grounded) return false;
  return unit.vel.y > 0 || leap.ignoreHeld;
}

export function startLeap(unit: UnitState, move: { x: number; z: number }): Leap {
  const face = { x: Math.sin(unit.aimYaw), z: Math.cos(unit.aimYaw) };
  const speed = (HOP_DISTANCE * GRAVITY) / (2 * JUMP_SPEED);
  return {
    takeoff: { ...unit.pos },
    face,
    push: held(move) ? null : { x: face.x * speed, z: face.z * speed },
    flipped: false,
    ignoreHeld: false,
  };
}

/** A long, low jump the way the ball is walking. `vy` replaces the ordinary jump's on take-off. */
export function startLongJump(unit: UnitState, move: { x: number; z: number }): { leap: Leap; vy: number } {
  const length = Math.hypot(move.x, move.z);
  const face = { x: move.x / length, z: move.z / length };
  const vy = Math.sqrt(2 * GRAVITY * LONG_JUMP_HEIGHT);
  const speed = (LONG_JUMP_AIR * GRAVITY) / (2 * vy);
  return {
    vy,
    leap: {
      takeoff: { ...unit.pos },
      face,
      push: null,
      flipped: false,
      ignoreHeld: false,
      long: { speed, landed: false, skid: LONG_SKID_SECONDS },
    },
  };
}

/** Turns the leap into a backflip from wherever the ball is now. False if it already is one. */
export function backflip(leap: Leap, unit: UnitState, keyHeld: boolean, gravityScale: number): boolean {
  if (leap.flipped) return false;
  const g = GRAVITY * gravityScale;
  const h = unit.pos.y - leap.takeoff.y;
  const vy = Math.sqrt(Math.max(0, 2 * GRAVITY * BACKFLIP_HEIGHT - 2 * g * h));
  const t = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, h))) / g; // time to fall back to take-off height
  unit.vel.y = vy;
  leap.push = {
    x: (leap.takeoff.x - leap.face.x * BACKFLIP_BACK - unit.pos.x) / t,
    z: (leap.takeoff.z - leap.face.z * BACKFLIP_BACK - unit.pos.z) / t,
  };
  leap.flipped = true;
  leap.ignoreHeld = keyHeld;
  return true;
}

/** Applies the push to the ball and returns the movement keys to pass on to the physics. */
export function steerLeap(
  leap: Leap,
  unit: UnitState,
  move: { x: number; z: number },
): { x: number; z: number } {
  if (leap.long) {
    const { landed, skid, speed } = leap.long;
    const v = landed ? (LONG_SKID_SPEED * skid) / LONG_SKID_SECONDS : speed;
    unit.vel.x = leap.face.x * v;
    unit.vel.z = leap.face.z * v;
    return { x: 0, z: 0 };
  }
  if (!held(move)) leap.ignoreHeld = false;
  const deaf = ignoresKeys(leap, unit);
  if (!deaf && held(move)) {
    leap.push = null;
    return move;
  }
  if (leap.push) {
    unit.vel.x = leap.push.x;
    unit.vel.z = leap.push.z;
  }
  return deaf ? { x: 0, z: 0 } : move;
}
