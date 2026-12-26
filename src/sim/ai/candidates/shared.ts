// The numbers and helpers that more than one family of candidate shots uses.
import {
  AIM_ORIGIN_HEIGHT,
  HOMING_CLIMB_SECONDS,
  type MatchEngine,
  MUZZLE_OFFSET,
} from '../../game/MatchEngine';
import type { UnitState, Vec3 } from '../../game/Types';
import { WEAPONS } from '../../game/Weapons';
import { GRAVITY } from '../../physics/PhysicsStepper';
import { raycastVoxels } from '../../physics/VoxelRaycast';
import { getAimDirection } from '../../core/math';

export const DEG_TO_RAD = Math.PI / 180;

export const SAMPLE_PITCHES_DEG = [15, 30, 45, 60, 72] as const;
export const SAMPLE_POWERS = [0.35, 0.55, 0.75, 0.95] as const;
const SAMPLE_FUSES = [2, 3, 4] as const;
export const MORTAR_SAMPLE_PITCHES_DEG = [45, 60, 72] as const;
export const MORTAR_SAMPLE_POWERS = [0.65, 0.9] as const;
export const SUPER_GRENADE_PITCHES_DEG = [35, 55] as const;
export const SUPER_GRENADE_POWERS = [0.55, 0.85] as const;
export const THROWABLE_MAX_HORIZ_DIST = 42;
export const SNIPER_MAX_DIST = 102;

export const HOMING_LAUNCH_PITCH_RAD = 62 * DEG_TO_RAD;
export const HOMING_LAUNCH_POWER = 0.7;
/** Distance the homing missile covers along its launch direction before it steers: muzzle offset + speed x climb time. */
const HOMING_CLIMB_LEN =
  MUZZLE_OFFSET +
  (WEAPONS.homing.minSpeed + (WEAPONS.homing.maxSpeed - WEAPONS.homing.minSpeed) * HOMING_LAUNCH_POWER) *
    HOMING_CLIMB_SECONDS;
/** How far gravity pulls the missile below the straight line by the end of the climb. */
const HOMING_CLIMB_SAG = 0.5 * GRAVITY * HOMING_CLIMB_SECONDS * HOMING_CLIMB_SECONDS;
export const HOMING_AMMO_PENALTY = 6;
export const FALCON_AMMO_PENALTY = 5;
export const FALCON_MIN_DIST = 8;
export const FALCON_CLIMB_PITCH_RAD = 60 * DEG_TO_RAD;
export const FALCON_CLIMB_CLEARANCE = 10;

export function horizontalDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function pickNearestFuses(estFlight: number, count: number): number[] {
  const sorted = [...SAMPLE_FUSES].sort(
    (a, b) => Math.abs(a - estFlight) - Math.abs(b - estFlight),
  );
  return sorted.slice(0, count);
}

/** True when terrain sits in a homing missile's unguided launch climb, where it would detonate. */
export function isHomingLaunchBlocked(engine: MatchEngine, active: UnitState, aimYaw: number): boolean {
  const origin: Vec3 = { x: active.pos.x, y: active.pos.y + AIM_ORIGIN_HEIGHT, z: active.pos.z };
  const dir = getAimDirection(aimYaw, HOMING_LAUNCH_PITCH_RAD);
  // The missile sags under gravity, so cast the chord to where the arc ends the climb (below the arc).
  // ponytail: overhangs between chord and arc are not detected; sample the arc if that matters.
  const chord: Vec3 = {
    x: dir.x * HOMING_CLIMB_LEN,
    y: dir.y * HOMING_CLIMB_LEN - HOMING_CLIMB_SAG,
    z: dir.z * HOMING_CLIMB_LEN,
  };
  const len = Math.hypot(chord.x, chord.y, chord.z);
  return raycastVoxels(engine.grid, origin, { x: chord.x / len, y: chord.y / len, z: chord.z / len }, len).hit;
}
