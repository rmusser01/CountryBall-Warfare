import type { UnitState } from '../core/Types';

/** Health a ball will have once the turn settles; 0 means it is beaten but still in play. */
export function effectiveHp(unit: UnitState): number {
  return unit.hp - (unit.pendingDamage ?? 0);
}

/**
 * Records a hit that comes off when the turn settles (see engine/Blasts.settleDamage). Returns how much
 * was added: never more than the ball has left.
 */
export function addPendingDamage(unit: UnitState, amount: number): number {
  const added = Math.max(0, Math.min(amount, effectiveHp(unit)));
  if (added > 0) unit.pendingDamage = (unit.pendingDamage ?? 0) + added;
  return added;
}
