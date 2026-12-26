import type { MatchView, Vec3 } from '../sim/game/Types';

/**
 * Local play steps the sim at a fixed 60 Hz, but frames arrive at the display's rate
 * (120 Hz on ProMotion) with jitter, so some frames run 0 sim steps and others 2.
 * Drawing raw sim state makes movement, aiming and the aim-locked cameras judder.
 * This draws units, projectiles and critters blended between the last two sim steps.
 *
 * It blends in place: `apply()` writes blended values into the live state for the
 * renderer and `restore()` must put the true values back before the sim steps or any
 * input handler runs (an action like Teleport writes `unit.pos`).
 */

const ANGLE_KEYS = ['yaw', 'aimYaw', 'aimPitch', 'pitch'] as const;
type AngleKey = (typeof ANGLE_KEYS)[number];
type Blendable = { id: string; pos: Vec3 } & Partial<Record<AngleKey, number>>;

interface Sample {
  x: number;
  y: number;
  z: number;
  angles: (number | undefined)[];
}

/** A bigger jump between two sim steps is a teleport or respawn: show it, don't slide it. */
const SNAP_DISTANCE = 6;

// Not core/math wrapAngle: rounds differently, gives [-π, π) where that gives (-π, π], and passes NaN on.
function wrapAngle(a: number): number {
  return a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
}

function take(e: Blendable): Sample {
  return { x: e.pos.x, y: e.pos.y, z: e.pos.z, angles: ANGLE_KEYS.map((k) => e[k]) };
}

function put(e: Blendable, s: Sample): void {
  e.pos.x = s.x;
  e.pos.y = s.y;
  e.pos.z = s.z;
  ANGLE_KEYS.forEach((k, i) => {
    const v = s.angles[i];
    if (v !== undefined) e[k] = v;
  });
}

function forEachBlendable(view: MatchView, fn: (key: string, e: Blendable) => void): void {
  for (const u of view.units) fn(`u:${u.id}`, u);
  for (const p of view.projectiles) fn(`p:${p.id}`, p);
  for (const c of view.activeCritters) fn(`c:${c.id}`, c);
}

export class RenderInterpolator {
  private readonly prev = new Map<string, Sample>();
  private readonly stash: Array<[Blendable, Sample]> = [];

  /** Record the state about to be stepped. Call right before every fixed sim step. */
  capture(view: MatchView): void {
    this.prev.clear();
    forEachBlendable(view, (key, e) => this.prev.set(key, take(e)));
  }

  /** Draw entities `alpha` (0..1) of the way from the previous sim step to the latest one. */
  apply(view: MatchView, alpha: number): void {
    this.restore();
    forEachBlendable(view, (key, e) => {
      const from = this.prev.get(key);
      if (!from) return;
      const to = take(e);
      if (Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) > SNAP_DISTANCE) return;

      this.stash.push([e, to]);
      e.pos.x = from.x + (to.x - from.x) * alpha;
      e.pos.y = from.y + (to.y - from.y) * alpha;
      e.pos.z = from.z + (to.z - from.z) * alpha;
      ANGLE_KEYS.forEach((k, i) => {
        const a = from.angles[i];
        const b = to.angles[i];
        if (a !== undefined && b !== undefined) e[k] = a + wrapAngle(b - a) * alpha;
      });
    });
  }

  /** Put the true sim state back. */
  restore(): void {
    for (const [e, s] of this.stash) put(e, s);
    this.stash.length = 0;
  }

  /** Forget samples, e.g. when a new match starts with reused unit ids. */
  reset(): void {
    this.restore();
    this.prev.clear();
  }
}
