import { raycastUnits, raycastVoxels } from '../physics/VoxelRaycast';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import { getAimDirection, SMG_RECOIL_PITCH } from './MatchEngine';
import { AIM_PITCH_MAX, AIM_PITCH_MIN, type UnitState, type Vec3 } from './Types';

/** Guns fire from this far above the middle of the ball. */
export const GUN_MUZZLE_Y = 0.35;
/** The lock catches an aim this close to the edge of an enemy ball (radians, about 3 degrees). */
const CATCH_MARGIN = 0.052;
/** It lets go further out than it catches, so a broken lock does not catch again at once. */
const RELEASE_FACTOR = 1.3;
/** How fast the aim turns onto the enemy, and how fast a small nudge is forgotten (per second). */
const SNAP_RATE = 30;
const NUDGE_FADE_RATE = 2.5;
/** Smaller changes aren't sent, or a settled lock would resend the aim forever. */
const SETTLED = 0.0005;
/** Heights to try on the enemy: the middle, then the top of a ball looking over a ridge. */
const AIM_HEIGHTS = [0, 0.6];

interface Angles {
  yaw: number;
  pitch: number;
}

// Not core/math wrapAngle: rounds differently, -π stays -π and NaN stays NaN.
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
/** Yaw counts for less the steeper the aim. */
const size = (a: Angles, pitch: number): number => Math.hypot(a.yaw * Math.cos(pitch), a.pitch);

/** What a gun fired along this aim would hit first. `units` must hold only balls the player can see. */
export function gunHit(
  grid: VoxelGrid,
  units: readonly UnitState[],
  shooter: UnitState,
  aim: Angles,
  range: number,
): { point: Vec3; unit: UnitState | null } {
  const from = { x: shooter.pos.x, y: shooter.pos.y + GUN_MUZZLE_Y, z: shooter.pos.z };
  const dir = getAimDirection(aim.yaw, aim.pitch);
  const wall = raycastVoxels(grid, from, dir, range);
  const ball = raycastUnits(units, from, dir, wall.hit ? wall.distance : range, shooter.id);
  if (ball) return { point: ball.point, unit: ball.unit };
  if (wall.hit) return { point: wall.point, unit: null };
  return {
    point: { x: from.x + dir.x * range, y: from.y + dir.y * range, z: from.z + dir.z * range },
    unit: null,
  };
}

/** The 3D guns' lock-on: catches an enemy near the aim, and holds the aim on it until steered away. */
export class GunLock {
  targetId: string | null = null;
  private owner = '';
  /** Where the player's own steering points, measured from the enemy. */
  private nudge: Angles = { yaw: 0, pitch: 0 };
  /** Rounds of the running burst whose recoil is already cancelled. */
  private steadied = 0;

  reset(): void {
    this.targetId = null;
    this.steadied = 0;
  }

  /**
   * Submachine gun burst: the pitch change that cancels the recoil of the rounds fired since last time.
   * Counted per round, not measured from the aim, which online is a moment old.
   */
  steady(roundsFired: number): number {
    if (this.targetId === null) return 0;
    const fresh = roundsFired - this.steadied;
    this.steadied = roundsFired;
    return -fresh * SMG_RECOIL_PITCH;
  }

  /**
   * One input step: takes the player's own steering, returns the aim change to use.
   * `turnKey` names the turn and ball, `settle` finishes the snap at once (the shot is going off).
   * `grip` below 1 catches and holds less far out: a scope slows the steering that has to break the lock.
   */
  step(
    turnKey: string,
    grid: VoxelGrid,
    units: readonly UnitState[],
    shooter: UnitState,
    lockRange: number,
    steer: Angles,
    dt: number,
    settle: boolean,
    grip = 1,
  ): Angles {
    if (turnKey !== this.owner) this.reset();
    this.owner = turnKey;

    const aim = { yaw: shooter.aimYaw, pitch: shooter.aimPitch };
    const held = units.find((u) => u.id === this.targetId);
    let line = held ? this.lineTo(grid, units, shooter, held, lockRange, grip) : null;

    if (line) {
      const steering = steer.yaw !== 0 || steer.pitch !== 0;
      const keep = steering ? 1 : Math.exp(-NUDGE_FADE_RATE * dt);
      this.nudge = {
        yaw: this.nudge.yaw * keep + steer.yaw,
        pitch: this.nudge.pitch * keep + steer.pitch,
      };
      if (size(this.nudge, line.pitch) > line.reach * RELEASE_FACTOR) {
        this.targetId = null;
        return {
          yaw: wrap(line.yaw + this.nudge.yaw - aim.yaw),
          pitch: line.pitch + this.nudge.pitch - aim.pitch,
        };
      }
    } else {
      this.targetId = null;
      let best = Infinity;
      for (const unit of units) {
        if (!unit.alive || unit.teamIndex === shooter.teamIndex) continue;
        const to = this.lineTo(grid, units, shooter, unit, lockRange, grip, {
          yaw: aim.yaw + steer.yaw,
          pitch: aim.pitch + steer.pitch,
        });
        if (!to || to.off >= best) continue;
        best = to.off;
        line = to;
        this.targetId = unit.id;
        this.nudge = {
          yaw: wrap(aim.yaw + steer.yaw - to.yaw),
          pitch: aim.pitch + steer.pitch - to.pitch,
        };
      }
      if (!line) return steer;
    }

    const turn = { yaw: wrap(line.yaw - aim.yaw), pitch: line.pitch - aim.pitch };
    const left = size(turn, line.pitch);
    if (left < SETTLED) return { yaw: 0, pitch: 0 };
    const share = settle || left < 0.002 ? 1 : 1 - Math.exp(-SNAP_RATE * dt);
    return { yaw: turn.yaw * share, pitch: turn.pitch * share };
  }

  /** The aim that hits `target`, or null: too far, behind something, or (with `near`) too far from that aim. */
  private lineTo(
    grid: VoxelGrid,
    units: readonly UnitState[],
    shooter: UnitState,
    target: UnitState,
    lockRange: number,
    grip: number,
    near?: Angles,
  ): (Angles & { reach: number; off: number }) | null {
    if (!target.alive) return null;
    const from = { x: shooter.pos.x, y: shooter.pos.y + GUN_MUZZLE_Y, z: shooter.pos.z };
    const distance = Math.hypot(
      target.pos.x - from.x,
      target.pos.y - from.y,
      target.pos.z - from.z,
    );
    if (distance > lockRange) return null;
    const reach = Math.asin(Math.min(1, target.capsuleRadius / Math.max(distance, 0.01))) + CATCH_MARGIN * grip;
    for (const height of AIM_HEIGHTS) {
      const x = target.pos.x - from.x;
      const z = target.pos.z - from.z;
      const up = Math.atan2(target.pos.y + height - from.y, Math.hypot(x, z));
      const aim = { yaw: Math.atan2(x, z), pitch: Math.min(AIM_PITCH_MAX, Math.max(AIM_PITCH_MIN, up)) };
      const off = near
        ? size({ yaw: wrap(near.yaw - aim.yaw), pitch: near.pitch - aim.pitch }, aim.pitch)
        : 0;
      if (off > reach) continue;
      if (gunHit(grid, units, shooter, aim, distance + 1).unit === target) return { ...aim, reach, off };
    }
    return null;
  }
}
