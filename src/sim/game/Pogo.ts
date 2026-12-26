import { GRAVITY } from '../physics/PhysicsStepper';
import { UNIT_COLLISION_RADIUS, type ActiveToolState, type Vec3 } from './Types';

/** Blocks each bounce rises, one step up for every landing with Space held. */
export const POGO_HEIGHTS: readonly number[] = [3, 5, 7, 9];
/** How fast the ball takes up the keys' speed, or stops without them, per second. */
export const POGO_STEER_RATE = 6;
/** Upward share of the push that throws a stomped ball away. */
export const STOMP_LIFT = 0.6;

const STOMP_MIN_DROP = 3;
const STOMP_MIN_DAMAGE = 15;
const STOMP_DAMAGE_PER_BLOCK = 20 / 6; // 35 from 9 blocks

/** Tools for which Space is held, not pressed. */
export const usesHeldJump = (tool: ActiveToolState | null): boolean =>
  tool?.kind === 'jetpack' || tool?.kind === 'pogo';

export const nextBounce = (bounce: number, held: boolean): number =>
  held ? Math.min(bounce + 1, POGO_HEIGHTS.length - 1) : 0;

/** Take-off speed. Under Lunar Boots it carries further up, as a jump does. */
export const bounceSpeed = (bounce: number): number => Math.sqrt(2 * GRAVITY * POGO_HEIGHTS[bounce]);

/** Damage of landing on someone after falling `drop` blocks, at most `max`. */
export const stompDamage = (drop: number, max: number): number =>
  Math.min(max, Math.round(STOMP_MIN_DAMAGE + Math.max(0, drop - STOMP_MIN_DROP) * STOMP_DAMAGE_PER_BLOCK));

/** Whether a falling ball at `rider` has come down on top of the one at `other`, not against its side. */
export function landsOn(rider: Vec3, other: Vec3): boolean {
  const up = rider.y - other.y;
  const dist = Math.hypot(rider.x - other.x, up, rider.z - other.z);
  return dist <= 2 * UNIT_COLLISION_RADIUS && up >= 0.6 * dist && up > 0;
}
