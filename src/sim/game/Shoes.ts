import { isUnderWaterline, UNIT_COLLISION_RADIUS, type ShoeId, type UnitState, type WeaponId } from './Types';

/** A pair lasts this many of the ball's own turns, the one it goes on in included. */
export const SHOE_TURNS = 2;
/** Running shoes: speed on foot, × the usual. */
export const RUN_SCALE = 1.5;
/** Climbing shoes: blocks per second straight up a wall. */
export const CLIMB_SPEED = 5;
/** Water shoes: how far below the surface a ball's feet can be. */
export const SNORKEL_DEPTH = 6;

export const SHOES: readonly ShoeId[] = ['running_shoes', 'ice_shoes', 'water_shoes', 'climbing_shoes'];
export const isShoes = (id: WeaponId): id is ShoeId => (SHOES as readonly WeaponId[]).includes(id);

export const wears = (unit: UnitState, kind: ShoeId): boolean => unit.shoes?.kind === kind;

/** Whether the ball drowns where it is. */
export function drowns(unit: UnitState, waterLevel: number): boolean {
  return wears(unit, 'water_shoes')
    ? unit.pos.y - UNIT_COLLISION_RADIUS + SNORKEL_DEPTH < waterLevel
    : isUnderWaterline(unit.pos, waterLevel);
}

/** Alive under water, where only water shoes let a ball be. */
export function isSubmerged(unit: UnitState, waterLevel: number): boolean {
  return wears(unit, 'water_shoes') && isUnderWaterline(unit.pos, waterLevel);
}
