import { AIM_PITCH_MAX, AIM_PITCH_MIN, type Vec3 } from '../sim/game/Types';

/** A second Space press this soon after a first one is a backflip. */
export const BACKFLIP_TAP_SECONDS = 0.3;

/** Spots the double press. Only a press made while the ball can hop starts one. */
export class JumpTaps {
  private firstMs: number | null = null;

  press(nowMs: number, canHop: boolean): 'jump' | 'backflip' {
    if (this.firstMs !== null && nowMs - this.firstMs <= BACKFLIP_TAP_SECONDS * 1000) {
      this.firstMs = null;
      return 'backflip';
    }
    this.firstMs = canHop ? nowMs : null;
    return 'jump';
  }

  reset(): void {
    this.firstMs = null;
  }
}

/** The keys that climb while the rope is attached: Q/E or ↑/↓, plus W/S in Side View, where they don't swing. */
export function reelKeys(side: boolean): readonly string[] {
  const climb = ['KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown'];
  return side ? [...climb, 'KeyW', 'KeyS'] : climb;
}

/** The held keys that go inert when the rope lets go. In Side View ←/→ swing on the rope but look around off it. */
export function releaseSpentKeys(side: boolean): readonly string[] {
  return side ? [...reelKeys(true), 'ArrowLeft', 'ArrowRight'] : reelKeys(false);
}

/** +1 climbs, -1 goes down. */
export function reelInput(held: ReadonlySet<string>, side: boolean): -1 | 0 | 1 {
  const has = (...codes: string[]): number =>
    (codes.some((c) => reelKeys(side).includes(c) && held.has(c)) ? 1 : 0);
  return (has('KeyQ', 'ArrowUp', 'KeyW') - has('KeyE', 'ArrowDown', 'KeyS')) as -1 | 0 | 1;
}

/** Scuba gear: +1 swims up, -1 down. Shift wins, because the touch button "Long" presses Space with it. */
export function swimInput(held: ReadonlySet<string>): -1 | 0 | 1 {
  if (held.has('ShiftLeft') || held.has('ShiftRight')) return -1;
  return held.has('Space') ? 1 : 0;
}

export function aimAtPoint(from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const x = to.x - from.x;
  const z = to.z - from.z;
  return { yaw: Math.atan2(x, z), pitch: Math.atan2(to.y - from.y, Math.hypot(x, z)) };
}

/** Smaller changes aren't sent, or a still mouse would resend the aim forever. */
const POINTING_EPSILON = 0.0005;

/** The 3D aim deltas that face the ball at a point just inside the block face under the pointer. */
export function pointingDelta(
  unit: { pos: Vec3; aimYaw: number; aimPitch: number },
  point: Vec3,
  normal: Vec3,
): { yaw: number; pitch: number } {
  const aim = aimAtPoint(unit.pos, {
    x: point.x - normal.x * 0.25,
    y: point.y - normal.y * 0.25,
    z: point.z - normal.z * 0.25,
  });
  const turn = aim.yaw - unit.aimYaw;
  const yaw = Math.atan2(Math.sin(turn), Math.cos(turn));
  const pitch = Math.min(AIM_PITCH_MAX, Math.max(AIM_PITCH_MIN, aim.pitch)) - unit.aimPitch;
  return {
    yaw: Math.abs(yaw) < POINTING_EPSILON ? 0 : yaw,
    pitch: Math.abs(pitch) < POINTING_EPSILON ? 0 : pitch,
  };
}
