import { holdOnPlane, planarDir } from '../voxel/StripPlane';
import { drowns } from './Shoes';
import { UNIT_COLLISION_RADIUS, type UnitState, type Vec3 } from '../core/Types';
import type { VoxelGrid } from '../voxel/VoxelGrid';
import {
  GRAVITY,
  GROUND_PROBE_DIST,
  isOutOfBoard,
  MOVE_SPEED,
  overlapsSolid,
  stepUnitMovement,
} from './PhysicsStepper';
import { raycastVoxels, type VoxelRayHit } from './VoxelRaycast';
import { distance3 } from '../core/math';

export const ROPE_REACH = 30;
export const ROPE_SWING_PUSH = 12;
export const ROPE_REEL_SPEED = 10;
export const ROPE_MAX_SPEED = 30;
export const ROPE_BOUNCE = 0.35;
/** The pull after firing from the ground stops with the swing this far clear of it. */
export const ROPE_CLEARANCE = 1.5;
export const ROPE_MIN_LENGTH = 1.5;
export const ROPE_MAX_PIVOTS = 16;
/** Climbing on from this close to the anchor takes the ball over the edge above it, */
const LEDGE_REACH = 3;
/** if the rock ends no more than this far above the anchor. */
const LEDGE_RISE = 2.5;

/** Only a hold at least this steep (the sine of 30°) pulls a standing ball off the ground. */
const PULL_MIN_SINE = 0.5;
/** Anchors and bend points sit this far outside the rock, so the rope's own line stays clear of it. */
const SURFACE_GAP = 0.05;
/** A rope this close to its full length is taut and can be swung. */
const TAUT_SLACK = 0.05;
/** A ball moving no faster than this (horizontally, and upwards) can be standing. */
const STAND_MAX_SPEED = MOVE_SPEED + 0.5;
const STAND_MAX_RISE = 0.5;
const MAX_SUBSTEP_DIST = 0.3;
const AXES = ['x', 'y', 'z'] as const;
const SIDES = [-1, 1] as const;

export interface RopeLine {
  /** `pivots[0]` is the anchor; the rest are the corners the rope bends round. */
  pivots: Vec3[];
  /** The free part, from the last pivot to the ball. */
  length: number;
  /** What is left of the pull after firing. */
  pull: number;
  /** Whether the last tick shortened the rope. */
  reeling: boolean;
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

function ballOverlaps(grid: VoxelGrid, x: number, y: number, z: number): boolean {
  return overlapsSolid(grid, x, y, z, UNIT_COLLISION_RADIUS);
}

/** The first block on the segment from `a` to `b`, or null if nothing is in the way. */
function blockBetween(grid: VoxelGrid, a: Vec3, b: Vec3): VoxelRayHit | null {
  const length = distance3(a, b);
  if (length < 1e-6) return null;
  const hit = raycastVoxels(grid, a, sub(b, a), length);
  return hit.hit ? hit : null;
}

export function lineIsClear(grid: VoxelGrid, a: Vec3, b: Vec3): boolean {
  return !blockBetween(grid, a, b);
}

/** The whole rope: every segment between pivots, plus the free part up to the ball. */
export function ropeTotal(rope: RopeLine, ball: Vec3): number {
  let total = distance3(rope.pivots[rope.pivots.length - 1], ball);
  for (let i = 1; i < rope.pivots.length; i++) total += distance3(rope.pivots[i - 1], rope.pivots[i]);
  return total;
}

/** The first solid block within reach along the ball's aim. */
export function findRopeHold(
  grid: VoxelGrid,
  unit: Pick<UnitState, 'pos' | 'aimYaw' | 'aimPitch'>,
): { point: Vec3; normal: Vec3; distance: number } | null {
  const level = Math.cos(unit.aimPitch);
  const aim = planarDir(grid, {
    x: Math.sin(unit.aimYaw) * level,
    y: Math.sin(unit.aimPitch),
    z: Math.cos(unit.aimYaw) * level,
  });
  const { hit, point, normal, distance } = raycastVoxels(grid, unit.pos, aim, ROPE_REACH);
  return hit ? { point, normal, distance } : null;
}

/** Latches `unit` to `hold`. A new latch wipes out the fall so far. */
export function attachRope(hold: { point: Vec3; normal: Vec3 }, unit: UnitState): RopeLine {
  const anchor = {
    x: hold.point.x + hold.normal.x * SURFACE_GAP,
    y: hold.point.y + hold.normal.y * SURFACE_GAP,
    z: hold.point.z + hold.normal.z * SURFACE_GAP,
  };
  const length = distance3(anchor, unit.pos);
  const rise = anchor.y - unit.pos.y;
  const pulls = unit.grounded && rise >= length * PULL_MIN_SINE;
  unit.fallStartY = unit.pos.y;
  return { pivots: [anchor], length, pull: pulls ? Math.max(0, length - rise + ROPE_CLEARANCE) : 0, reeling: false };
}

/** Shortens or pays out the rope: the pull after firing, or the reel keys, which cancel it. */
function reelRope(unit: UnitState, rope: RopeLine, reel: number, dt: number): void {
  const before = rope.length;
  const pivot = rope.pivots[rope.pivots.length - 1];
  const step = ROPE_REEL_SPEED * dt;
  // A rope that is already shorter than the minimum keeps its length.
  const shortest = Math.min(rope.length, ROPE_MIN_LENGTH);
  if (reel !== 0) rope.pull = 0;
  if (rope.pull > 0) {
    const pulled = Math.min(rope.pull, step);
    rope.length = Math.max(shortest, rope.length - pulled);
    rope.pull -= pulled;
  } else if (reel > 0) {
    // Slack comes in at once, or "up" would seem dead until the rope is tight.
    const tight = Math.max(shortest, Math.min(rope.length, distance3(pivot, unit.pos)));
    rope.length = Math.max(shortest, tight - step);
    keepSwingSpeed(unit, pivot, rope.length / tight);
  } else if (reel < 0 && distance3(pivot, unit.pos) >= before - TAUT_SLACK) {
    // Only a tight rope pays out: a loose one would let the ball drop and then jerk it.
    const bent = ropeTotal(rope, unit.pos) - distance3(pivot, unit.pos);
    rope.length += Math.min(step, Math.max(0, ROPE_REACH - bent - rope.length));
    if (rope.length > before) letDown(unit, pivot);
  }

  const reeling = rope.length < before - 1e-9;
  if (rope.reeling && !reeling) stopReelSpeed(unit, pivot);
  rope.reeling = reeling;
}

/** Going down is as steady as going up: the ball keeps up with the rope instead of falling after it. */
function letDown(unit: UnitState, pivot: Vec3): void {
  const to = sub(pivot, unit.pos);
  if (to.y <= 0) return;
  const length = Math.hypot(to.x, to.y, to.z);
  const away = -(unit.vel.x * to.x + unit.vel.y * to.y + unit.vel.z * to.z) / length;
  const add = Math.max(0, ROPE_REEL_SPEED - away) / length;
  for (const axis of AXES) unit.vel[axis] -= to[axis] * add;
}

/** A shorter rope would swing the ball faster and faster: climbing takes that extra speed off again. */
function keepSwingSpeed(unit: UnitState, pivot: Vec3, shortened: number): void {
  const to = sub(pivot, unit.pos);
  const square = to.x * to.x + to.y * to.y + to.z * to.z || 1;
  const along = (unit.vel.x * to.x + unit.vel.y * to.y + unit.vel.z * to.z) / square;
  for (const axis of AXES) unit.vel[axis] = to[axis] * along + (unit.vel[axis] - to[axis] * along) * shortened;
}

/** When a reel stops, the speed it gave the ball towards the pivot goes with it: that wasn't the swing. */
function stopReelSpeed(unit: UnitState, pivot: Vec3): void {
  const to = sub(pivot, unit.pos);
  const length = Math.hypot(to.x, to.y, to.z) || 1;
  const towards = (unit.vel.x * to.x + unit.vel.y * to.y + unit.vel.z * to.z) / length;
  const cut = Math.min(Math.max(towards, 0), ROPE_REEL_SPEED) / length;
  unit.vel.x -= to.x * cut;
  unit.vel.y -= to.y * cut;
  unit.vel.z -= to.z * cut;
}

/** One tick in the air: swing push, gravity, the rope's pull back onto its length, then the rock. */
function hang(
  grid: VoxelGrid,
  unit: UnitState,
  rope: RopeLine,
  push: { x: number; z: number },
  dt: number,
  gravityScale: number,
  climbing: boolean,
): void {
  const { pos, vel } = unit;
  const pivot = rope.pivots[rope.pivots.length - 1];
  if (distance3(pos, pivot) >= rope.length - TAUT_SLACK) {
    // Two keys at once push no harder than one.
    const swing = (ROPE_SWING_PUSH * dt) / Math.max(1, Math.hypot(push.x, push.z));
    vel.x += push.x * swing;
    vel.z += push.z * swing;
  }
  vel.y -= GRAVITY * gravityScale * dt;
  holdOnPlane(grid, pos, vel);

  const next = { x: pos.x + vel.x * dt, y: pos.y + vel.y * dt, z: pos.z + vel.z * dt };
  const reach = distance3(next, pivot);
  if (reach > rope.length) {
    const k = rope.length / reach;
    for (const axis of AXES) {
      next[axis] = pivot[axis] + (next[axis] - pivot[axis]) * k;
      vel[axis] = (next[axis] - pos[axis]) / dt;
    }
  }

  const speed = Math.hypot(vel.x, vel.y, vel.z);
  if (speed > ROPE_MAX_SPEED) {
    for (const axis of AXES) vel[axis] *= ROPE_MAX_SPEED / speed;
  }

  if (moveBall(grid, pos, vel, sub(next, pos), dt, climbing)) rope.length = Math.max(rope.length, distance3(pos, pivot));
}

/**
 * Moves the ball by `move` (no further than top speed allows) in short sub-steps, one axis at a time.
 * A blocked axis stops and bounces its velocity; a climbing ball slides out from under an edge instead.
 * Returns whether anything was hit.
 */
function moveBall(grid: VoxelGrid, pos: Vec3, vel: Vec3, move: Vec3, dt: number, climbing: boolean): boolean {
  let length = Math.hypot(move.x, move.y, move.z);
  const longest = ROPE_MAX_SPEED * dt;
  if (length > longest) {
    for (const axis of AXES) move[axis] *= longest / length;
    length = longest;
  }
  const steps = Math.max(1, Math.ceil(length / MAX_SUBSTEP_DIST));
  let hit = false;
  for (let i = 0; i < steps; i++) {
    for (const axis of AXES) {
      if (!move[axis]) continue;
      const from = pos[axis];
      pos[axis] += move[axis] / steps;
      if (!ballOverlaps(grid, pos.x, pos.y, pos.z)) continue;
      pos[axis] = from;
      hit = true;
      if (climbing && axis === 'y' && move.y > 0 && slideOut(grid, pos, move.y / steps)) continue;
      move[axis] = 0;
      vel[axis] *= climbing ? 0 : -ROPE_BOUNCE;
    }
  }
  return hit;
}

/** Moves a ball whose way up is blocked by an edge sideways, `step` at most. False if no edge is near enough. */
function slideOut(grid: VoxelGrid, pos: Vec3, step: number): boolean {
  for (let away = 0.1; away <= UNIT_COLLISION_RADIUS + 0.1; away += 0.1) {
    for (const [dx, dz] of sideways(grid)) {
      if (ballOverlaps(grid, pos.x + dx * away, pos.y + step, pos.z + dz * away)) continue;
      const slide = Math.min(step, away);
      if (ballOverlaps(grid, pos.x + dx * slide, pos.y, pos.z + dz * slide)) continue;
      pos.x += dx * slide;
      pos.z += dz * slide;
      return true;
    }
  }
  return false;
}

const sideways = (grid: VoxelGrid): readonly (readonly [number, number])[] =>
  grid.strip ? [[1, 0], [-1, 0]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** How far in from the edge the ball gets off, best first; the last one is for ledges one block wide. */
const LEDGE_SPOTS = [UNIT_COLLISION_RADIUS, 0.5, 0.15];

/** Where a ball that has climbed right up to the anchor can get onto the rock: a spot to stand on above it. */
export function ledgeAbove(grid: VoxelGrid, rope: RopeLine, ball: Vec3): Vec3 | null {
  const anchor = rope.pivots[0];
  if (rope.pivots.length > 1 || distance3(anchor, ball) > LEDGE_REACH) return null;
  const free = (x: number, y: number, z: number): boolean => !ballOverlaps(grid, x, y, z);
  for (const inward of LEDGE_SPOTS) {
    for (const [dx, dz] of sideways(grid)) {
      const rim = { x: anchor.x + dx * 2 * SURFACE_GAP, z: anchor.z + dz * 2 * SURFACE_GAP };
      let top = Math.floor(anchor.y - 2 * SURFACE_GAP);
      if (!grid.isSolid(rim.x, top, rim.z)) continue;
      while (grid.isSolid(rim.x, top, rim.z)) top++;
      if (top - anchor.y > LEDGE_RISE) continue;
      const spot = { x: anchor.x + dx * inward, y: top + UNIT_COLLISION_RADIUS, z: anchor.z + dz * inward };
      let clear = free(spot.x, spot.y, spot.z) && free((ball.x + spot.x) / 2, spot.y, (ball.z + spot.z) / 2);
      for (let y = ball.y; clear && y < spot.y; y += 0.5) clear = free(ball.x, y, ball.z);
      if (clear) return spot;
    }
  }
  return null;
}

/**
 * The places the rope from `a` to `b` could bend round `block`, just outside its edges: on a strip its
 * four corners on the play plane, in 3D the point on each of the 12 edges that makes the shortest path.
 */
function edgePoints(grid: VoxelGrid, block: Vec3, a: Vec3, b: Vec3): Vec3[] {
  const outside = (axis: (typeof AXES)[number], side: number) => block[axis] + 0.5 + side * (0.5 + SURFACE_GAP);
  const points: Vec3[] = [];
  if (grid.strip) {
    for (const sx of SIDES) {
      for (const sy of SIDES) points.push({ x: outside('x', sx), y: outside('y', sy), z: a.z });
    }
    return points;
  }
  for (let i = 0; i < 3; i++) {
    const along = AXES[i];
    const u = AXES[(i + 1) % 3];
    const w = AXES[(i + 2) % 3];
    for (const su of SIDES) {
      for (const sw of SIDES) {
        const point = { x: 0, y: 0, z: 0 };
        point[u] = outside(u, su);
        point[w] = outside(w, sw);
        // Unfolded flat, the shortest way over an edge is a straight line: split it by the two distances.
        const fromA = Math.hypot(a[u] - point[u], a[w] - point[w]);
        const fromB = Math.hypot(b[u] - point[u], b[w] - point[w]);
        const t = fromA + fromB > 1e-9 ? fromA / (fromA + fromB) : 0;
        point[along] = Math.min(block[along] + 1, Math.max(block[along], a[along] + (b[along] - a[along]) * t));
        points.push(point);
      }
    }
  }
  return points;
}

/** The shortest clear way round whatever blocks the line from `pivot` to `ball`, or null if there is none. */
function bendPoint(grid: VoxelGrid, pivot: Vec3, ball: Vec3): Vec3 | null {
  let best: Vec3 | null = null;
  let shortest = Infinity;
  // Cast from both ends: the block nearest the ball may be the one the rope has to go round.
  for (const hit of [blockBetween(grid, pivot, ball), blockBetween(grid, ball, pivot)]) {
    if (!hit) continue;
    for (const point of edgePoints(grid, hit.voxel, pivot, ball)) {
      const length = distance3(pivot, point) + distance3(point, ball);
      if (length < shortest && lineIsClear(grid, pivot, point) && lineIsClear(grid, point, ball)) {
        shortest = length;
        best = point;
      }
    }
  }
  return best;
}

export function stepRope(
  grid: VoxelGrid,
  unit: UnitState,
  rope: RopeLine,
  push: { x: number; z: number },
  reel: number,
  waterLevel: number,
  dt: number,
  gravityScale = 1,
): { drowned: boolean; standing: boolean } {
  const { pos, vel } = unit;
  const from = { ...pos };
  const lengthBefore = rope.length;
  const pivot = rope.pivots[rope.pivots.length - 1];

  reelRope(unit, rope, reel, dt);

  const standing =
    ballOverlaps(grid, pos.x, pos.y - GROUND_PROBE_DIST, pos.z) &&
    Math.hypot(vel.x, vel.z) <= STAND_MAX_SPEED &&
    vel.y <= STAND_MAX_RISE &&
    distance3(pos, pivot) <= rope.length;
  if (standing) {
    unit.grounded = true;
    unit.fallStartY = pos.y;
    if (stepUnitMovement(grid, unit, push, false, waterLevel, dt, gravityScale).drowned) {
      return { drowned: true, standing };
    }
    // The end of the rope: the step is not taken.
    if (distance3(pos, pivot) > rope.length) {
      Object.assign(pos, from);
      vel.x = 0;
      vel.y = 0;
      vel.z = 0;
    }
  } else {
    hang(grid, unit, rope, push, dt, gravityScale, reel > 0);
  }

  if (!lineIsClear(grid, pivot, pos)) {
    const bend = rope.pivots.length < ROPE_MAX_PIVOTS ? bendPoint(grid, pivot, pos) : null;
    if (bend) {
      rope.length = Math.max(rope.length - distance3(pivot, bend), distance3(bend, pos));
      rope.pivots.push(bend);
    } else {
      // Nowhere to bend: the rope stops the ball where it was.
      Object.assign(pos, from);
      rope.length = lengthBefore;
      for (const axis of AXES) vel[axis] *= -ROPE_BOUNCE;
    }
  } else {
    while (rope.pivots.length > 1 && lineIsClear(grid, rope.pivots[rope.pivots.length - 2], pos)) {
      const dropped = rope.pivots.pop()!;
      rope.length += distance3(rope.pivots[rope.pivots.length - 1], dropped);
    }
  }

  // The rope breaks every fall.
  unit.fallStartY = pos.y;
  unit.settled = false;
  unit.grounded = ballOverlaps(grid, pos.x, pos.y - GROUND_PROBE_DIST, pos.z);
  return { drowned: drowns(unit, waterLevel) || isOutOfBoard(pos, grid), standing };
}
